// Camp This Weekend (working title; formerly Weekend Finder): serves the site, and on a timer fetches National Weather Service
// forecasts for every park and stores one weekend summary file in Workers KV.

import curated from '../public/parks.json';
import federalExport from '../public/federal-campgrounds.json'; // weekly, from Recreation.gov's full export (GitHub Action)
import { weekendWindow, summarize } from './weather.js';
import { TPWD_CAMPGROUNDS_URL, buildParkList, ridbUrl, RIDB_PAGE, ridbParks, mergeFederal } from './parks.js';
import { weekendNights, longNights, monthUrls, facilityId, summarizeAvailability } from './availability.js';
import draftRatings from '../public/ratings.json'; // first-pass quality ratings; saved ones in KV win
import { mergeRatings, ratingFromBody } from './ratings.js';
import '../public/score.js'; // the one scoring method, shared with the site: sets globalThis.CTWScore
import { BURN_BAN_FEED, BURN_BAN_PAGE, COUNTIES_URL, decodeFeed, parseBurnBans, countyIndex, countyOf, nearestCounty } from './bans.js';

const BANS_MAX_AGE = 6 * 3600e3;   // check the burn ban feed every 6 hours
const WX_MAX_AGE = 3 * 3600e3;     // refresh each park's forecast every 3 hours
const AVAIL_MAX_AGE = 12 * 3600e3; // check each federal campground's availability about twice a day

const Score = globalThis.CTWScore;

// Metro editions for social posts and the email: center point, and parks within about 2.5 hours.
const METROS = {
  statewide: { name: 'Texas', lon: -97.74, lat: 30.27, hrs: 99 },
  austin: { name: 'Austin', lon: -97.74, lat: 30.27, hrs: 2.5 },
  dfw: { name: 'Dallas–Fort Worth', lon: -96.97, lat: 32.78, hrs: 2.5 },
  houston: { name: 'Houston', lon: -95.37, lat: 29.76, hrs: 2.5 },
  'san-antonio': { name: 'San Antonio', lon: -98.49, lat: 29.42, hrs: 2.5 }
};

const PARKS_MAX_AGE = 7 * 24 * 3600e3; // rebuild the park list weekly

// The NWS asks every app to identify itself with a contact. Put your own email here.
// TODO before going public: replace the email with the site's URL (owner doesn't want their email public).
const USER_AGENT = '(weekend-finder, benpresley@gmail.com)';

// The free Workers plan allows 50 outside requests per run, so each run updates a
// batch of parks and picks up where the last one stopped. On the $5/month paid plan,
// raise this to cover every park in one run.
const REQUESTS_PER_RUN = 45;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/api/weekend') {
      const data = await env.WX.get('weekend', { type: 'json' });
      if (!data) return json({ error: 'No forecast stored yet' }, 503);
      const { grids, cursor, errors, ...pub } = data; // keep internal fields private
      return json(pub, 200, { 'Cache-Control': 'public, max-age=300' });
    }

    // Email sign-ups: the free Wednesday picks ("picks") and the season pass waitlist ("pass").
    // Each address is its own KV key, so there are no write races. Nothing is emailed yet.
    if (url.pathname === '/api/signup' && request.method === 'POST') {
      let body = {};
      try { body = await request.json(); } catch {}
      const email = String(body.email || '').trim().toLowerCase();
      const list = ['picks', 'pass'].includes(body.list) ? body.list : null;
      const zip = /^\d{5}$/.test(String(body.zip || '')) ? String(body.zip) : null;
      if (body.website) return json({ ok: true });                       // filled-in hidden field = a bot
      if (!list || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'Please enter a valid email.' }, 400);
      const key = `signup:${list}:${email}`;
      const had = await env.WX.get(key);
      const at = had ? JSON.parse(had).at : new Date().toISOString();
      await env.WX.put(key, JSON.stringify({ at, zip }), { metadata: { at, zip } });
      return json({ ok: true, already: !!had });
    }

    // Owner-only list of sign-ups: /api/signups?key=YOUR_REFRESH_KEY
    if (url.pathname === '/api/signups') {
      if (!env.REFRESH_KEY || url.searchParams.get('key') !== env.REFRESH_KEY) return json({ error: 'Not allowed' }, 403);
      const out = { picks: [], pass: [] };
      let cursor;
      do {
        const page = await env.WX.list({ prefix: 'signup:', cursor });
        for (const k of page.keys) { const [, list, email] = k.name.split(':'); out[list]?.push({ email, ...(k.metadata || {}) }); }
        cursor = page.list_complete ? null : page.cursor;
      } while (cursor);
      return json({ picks: out.picks.length, pass: out.pass.length, ...out });
    }

    // Manual refresh: /api/refresh?key=YOUR_REFRESH_KEY  (add &rebuild to also rebuild the park list now)
    if (url.pathname === '/api/parks') {
      const list = await ratedParks(env);
      return json(list, 200, { 'Cache-Control': 'public, max-age=600' });
    }

    // Quality ratings from the review table. Save: POST {key, id, q: 1|2|3|null, note}.
    // Backup of every hand-set rating: GET /api/ratings?key=YOUR_REFRESH_KEY
    if (url.pathname === '/api/ratings') {
      let body = {};
      if (request.method === 'POST') { try { body = await request.json(); } catch {} }
      const key = request.method === 'POST' ? body.key : url.searchParams.get('key');
      if (!env.REFRESH_KEY || key !== env.REFRESH_KEY) return json({ error: 'Not allowed' }, 403);
      const saved = (await env.WX.get('ratings', { type: 'json' })) || {};
      if (request.method !== 'POST') return json(saved);
      if (body.check) return json({ ok: true }); // the review table's "Save key" button checks the key
      const { list } = await getParks(env, { build: false });
      const r = ratingFromBody(body, new Set(list.map(p => p.id)));
      if (r.error) return json({ error: r.error }, 400);
      saved[r.id] = r.record;
      await env.WX.put('ratings', JSON.stringify(saved));
      return json({ ok: true, id: r.id, ...r.record });
    }

    // This weekend's top picks for a social post or the email, ranked by the same score as the site.
    // /api/picks?metro=austin (statewide, austin, dfw, houston, san-antonio) or ?lat=..&lon=..&hrs=..
    // Only parks rated 2 or 3 are included; add &all to include every park (for checking).
    if (url.pathname === '/api/picks') {
      const m = METROS[url.searchParams.get('metro') || 'statewide'];
      const lat = +url.searchParams.get('lat') || m?.lat, lon = +url.searchParams.get('lon') || m?.lon;
      const hrs = +url.searchParams.get('hrs') || m?.hrs || 2.5, n = Math.min(+url.searchParams.get('n') || 10, 50);
      if (!lat || !lon) return json({ error: 'Unknown metro' }, 400);
      const L = await env.WX.get('weekend', { type: 'json' });
      if (!L) return json({ error: 'No forecast stored yet' }, 503);
      const thu = url.searchParams.has('thu'), bans = Score.banSet(L), all = url.searchParams.has('all');
      const parks = (await ratedParks(env)).map(p => Score.applyWeekend(p, L, { thu, bans }));
      const rows = Score.rank(parks, { lon, lat, hrs, filter: p => all || Score.shareable(p) });
      return json({
        edition: m && !url.searchParams.get('lat') ? m.name : 'Custom', weekend: thu ? L.weekendLong : L.weekend,
        forecastUpdated: L.updated, burnBansAsOf: L.bans?.asOf || null, onlyRated: !all,
        picks: rows.slice(0, n).map(p => ({
          id: p.id, name: p.name, type: p.type, county: p.county, score: p.full ? null : p.score, full: p.full,
          parts: { weather: Math.round(p.ws), quality: p.qA, lesserKnown: p.lkA, sites: p.avA },
          quality: p.q ?? null, qualityBy: p.qBy || null, driveHours: Math.round(p.h * 10) / 10,
          forecast: { hi: p.w.hi, lo: p.w.lo, rain: p.w.rain, gust: p.w.gust },
          sites: p.real ? { open: p.sites, cabins: p.cabins || 0, status: p.avst, asOf: L.avail[p.id]?.at || null } : null,
          tentOnly: Score.tentOnly(p), walkInOnly: Score.walkInOnly(p),
          burnBan: !!p.ban, book: p.book || null, highlight: p.hi || ''
        }))
      }, 200, { 'Cache-Control': 'public, max-age=300' });
    }

    if (url.pathname === '/api/refresh') {
      if (!env.REFRESH_KEY || url.searchParams.get('key') !== env.REFRESH_KEY) return json({ error: 'Not allowed' }, 403);
      const result = await refresh(env, { rebuildParks: url.searchParams.has('rebuild') });
      return json(result);
    }

    // Look up one Recreation.gov facility with our key, to see why it is or isn't in the list:
    // /api/facility?key=YOUR_REFRESH_KEY&id=232511
    if (url.pathname === '/api/facility') {
      if (!env.REFRESH_KEY || url.searchParams.get('key') !== env.REFRESH_KEY) return json({ error: 'Not allowed' }, 403);
      if (!env.RIDB_KEY) return json({ error: 'No RIDB_KEY set' }, 400);
      const id = (url.searchParams.get('id') || '').replace(/\D/g, '');
      const r = await fetch(`https://ridb.recreation.gov/api/v1/facilities/${id}?full=true`, { headers: { apikey: env.RIDB_KEY, Accept: 'application/json' } });
      if (!r.ok) return json({ error: `${r.status} from Recreation.gov` }, 502);
      const f = await r.json();
      const { list } = await getParks(env, { build: false });
      return json({
        name: f.FacilityName, type: f.FacilityTypeDescription, reservable: f.Reservable,
        lat: f.FacilityLatitude, lon: f.FacilityLongitude,
        addresses: (f.FACILITYADDRESS || []).map(a => ({ type: a.FacilityAddressType, city: a.City, state: a.AddressStateCode })),
        organizations: (f.ORGANIZATION || []).map(o => o.OrgName),
        recAreas: (f.RECAREA || []).map(a => a.RecAreaName),
        inOurList: list.some(p => p.id === `ridb-${id}` || (p.book || '').endsWith(`/campgrounds/${id}`))
      });
    }

    if (url.pathname === '/api/status') {
      const data = await env.WX.get('weekend', { type: 'json' });
      const { list: parks, built } = await getParks(env, { build: false });
      const signups = { picks: 0, pass: 0 };
      try { for (const k of (await env.WX.list({ prefix: 'signup:' })).keys) signups[k.name.split(':')[1]]++; } catch {}
      return json({
        signups,
        parkListBuilt: built,
        federalCampgrounds: (await env.WX.get('parks', { type: 'json' }))?.federalCount ?? 0,
        recreationGov: (await env.WX.get('parks', { type: 'json' }))?.ridbInfo ?? null,
        parksWithCounty: parks.filter(p => p.county).length,
        availabilityChecked: Object.keys(data?.avail || {}).length,
        burnBans: data?.bans ? { asOf: data.bans.asOf, counties: data.bans.counties.length, checked: data.bans.fetched } : null,
        federalNote: env.RIDB_KEY ? undefined : 'Add a RIDB_KEY secret to include Army COE, national forest and national park campgrounds.',
        weekend: data?.weekend, updated: data?.updated,
        parksWithForecast: data ? Object.keys(data.parks || {}).length : 0,
        parksTotal: parks.length, recentErrors: data?.errors || []
      });
    }

    return env.ASSETS.fetch(request);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(refresh(env));
  }
};

// The park list with quality ratings on it: drafts from public/ratings.json, hand-set ones from KV.
async function ratedParks(env) {
  const { list } = await getParks(env, { build: false });
  const saved = (await env.WX.get('ratings', { type: 'json' })) || {};
  return mergeRatings(list, draftRatings, saved);
}

async function nws(url) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/geo+json' } });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).pathname}`);
  return res.json();
}

// The park list: built from Texas Parks and Wildlife's campground layer, stored in KV,
// rebuilt weekly. Falls back to the curated list if the state's service is unavailable.
async function getParks(env, { build = true, force = false } = {}) {
  const stored = await env.WX.get('parks', { type: 'json' });
  const age = stored ? Date.now() - Date.parse(stored.built) : Infinity;
  // Weekly, or sooner (every 6 hours) if counties weren't matched last time.
  // ...and rebuild right away when a new federal export file has been deployed.
  const sameExport = (stored?.exportCount ?? 0) === (Array.isArray(federalExport) ? federalExport.length : 0);
  const fresh = age < PARKS_MAX_AGE && (stored.counties || age < 6 * 3600e3) && sameExport;
  if (!force && (fresh || (!build && stored))) return { ...stored, rebuilt: false };
  if (!build) return { list: curated, built: null, rebuilt: false };
  try {
    const res = await fetch(TPWD_CAMPGROUNDS_URL, { headers: { 'User-Agent': USER_AGENT } });
    if (!res.ok) throw new Error(`${res.status} from Texas Parks and Wildlife`);
    const body = await res.json();
    let list = buildParkList(body.features, curated);
    if (list.length < 40) throw new Error(`only ${list.length} parks in the state layer`);
    let requests = 1, federalError = null, federalCount = 0, ridbInfo = null;
    // Federal campgrounds: prefer the weekly full-export file; fall back to the RIDB API.
    const useExport = Array.isArray(federalExport) && federalExport.length >= 50;
    if (useExport) {
      const federal = ridbParks(federalExport, curated);
      ridbInfo = { source: 'full export', exportCampgrounds: federalExport.length };
      if (federal.length) list = mergeFederal(list, federal, curated);
    } else if (env.RIDB_KEY) {
      try {
        const facilities = [];
        let total = Infinity;
        for (let offset = 0; offset < total && requests < 30; offset += RIDB_PAGE) {
          const r = await fetch(ridbUrl(offset), { headers: { apikey: env.RIDB_KEY, Accept: 'application/json' } });
          requests++;
          if (!r.ok) throw new Error(`${r.status} from Recreation.gov`);
          const page = await r.json();
          facilities.push(...(page.RECDATA || []));
          total = page.METADATA?.RESULTS?.TOTAL_COUNT ?? 0;
        }
        ridbInfo = { total, fetched: facilities.length, campgroundsBeforeCleanup: facilities.filter(f => /campground/i.test(f.FacilityTypeDescription || '')).length };
        const federal = ridbParks(facilities, curated);
        federalCount = federal.length;
        if (federal.length) list = mergeFederal(list, federal, curated);
      } catch (err) {
        federalError = err.message;
      }
    }
    // Match every park to its county, for burn bans.
    let counties = false;
    try {
      const r = await fetch(COUNTIES_URL, { headers: { 'User-Agent': USER_AGENT } });
      requests++;
      if (!r.ok) throw new Error(`${r.status} from the county map`);
      const index = countyIndex((await r.json()).features);
      if (index.length < 200) throw new Error(`only ${index.length} counties in the county map`);
      for (const p of list) p.county = countyOf(index, p.lon, p.lat) || nearestCounty(index, p.lon, p.lat);
      // Drop federal campgrounds outside Texas (Recreation.gov's state filter lets a few through).
      list = list.filter(p => p.county || !String(p.id).startsWith('ridb-'));
      counties = true;
    } catch (err) {
      federalError = [federalError, `counties: ${err.message}`].filter(Boolean).join('; ');
    }
    federalCount = list.filter(p => p.type && !['state', 'sna'].includes(p.type) && p.book?.includes('/campgrounds/')).length;
    const record = { built: new Date().toISOString(), list, federalCount, federalError, counties, ridbInfo, exportCount: Array.isArray(federalExport) ? federalExport.length : 0 };
    await env.WX.put('parks', JSON.stringify(record));
    try { await env.WX.delete('ridbSweep'); } catch { /* leftover from an earlier approach; fine if missing */ }
    return { ...record, rebuilt: true, requests, error: federalError || undefined };
  } catch (err) {
    const fallback = stored || { list: curated, built: null };
    return { ...fallback, rebuilt: true, error: err.message };
  }
}

async function refresh(env, { rebuildParks = false } = {}) {
  const win = weekendWindow();
  const parkInfo = await getParks(env, { force: rebuildParks });
  const parks = parkInfo.list;
  const data = (await env.WX.get('weekend', { type: 'json' })) || {};
  data.grids ||= {};
  data.weekendLong = win.thu?.label || null;
  if (data.weekend !== win.label) {   // a new weekend: start fresh
    data.weekend = win.label;
    data.parks = {};
    data.avail = {};
  }
  data.avail ||= {};
  data.parks ||= {};
  // Drop parks no longer on the list.
  const ids = new Set(parks.map(p => p.id));
  for (const k of Object.keys(data.parks)) if (!ids.has(k)) delete data.parks[k];
  for (const k of Object.keys(data.grids)) if (!ids.has(k)) delete data.grids[k];
  for (const k of Object.keys(data.avail)) if (!ids.has(k)) delete data.avail[k];

  if (parkInfo.error) data.errors = [...(data.errors || []), `${new Date().toISOString()} park list: ${parkInfo.error}`].slice(-20);

  let budget = REQUESTS_PER_RUN - (parkInfo.rebuilt ? (parkInfo.requests || 1) : 0);

  // County burn bans, read from the Forest Service's feed a few times a day.
  if (!data.bans || Date.now() - Date.parse(data.bans.fetched) > BANS_MAX_AGE) {
    try {
      const r = await fetch(BURN_BAN_FEED, { headers: { 'User-Agent': USER_AGENT } });
      budget--;
      if (!r.ok) throw new Error(`${r.status} from the burn ban feed`);
      data.bans = { ...parseBurnBans(decodeFeed(await r.arrayBuffer())), fetched: new Date().toISOString(), source: BURN_BAN_PAGE };
      data.errors = (data.errors || []).filter(e => !e.includes(' burn bans: ')); // clear old burn ban errors
    } catch (err) {
      data.errors = [...(data.errors || []), `${new Date().toISOString()} burn bans: ${err.message}`].slice(-20);
    }
  }
  const gridCache = new Map(); // parks that share a forecast grid square share one request
  let i = data.cursor || 0;
  let updated = 0;
  for (let n = 0; n < parks.length && budget > 0; n++) {
    const park = parks[i % parks.length];
    const prev = data.parks[park.id];
    if (prev && Date.now() - Date.parse(prev.at) < WX_MAX_AGE) { i++; continue; } // still fresh
    try {
      let gridUrl = data.grids[park.id];
      if (!gridUrl) {                  // first time only: find the park's forecast grid square
        if (budget < 2) break;
        const point = await nws(`https://api.weather.gov/points/${park.lat.toFixed(4)},${park.lon.toFixed(4)}`);
        budget--;
        gridUrl = data.grids[park.id] = point.properties.forecastGridData;
      }
      let summary = gridCache.get(gridUrl);
      if (!summary) {
        const grid = await nws(gridUrl);
        budget--;
        summary = summarize(grid, win);
        gridCache.set(gridUrl, summary);
      }
      data.parks[park.id] = { ...summary, at: new Date().toISOString() };
      updated++;
    } catch (err) {
      budget--;
      data.errors = [...(data.errors || []), `${new Date().toISOString()} ${park.id}: ${err.message}`].slice(-20);
    }
    i++;
  }

  data.cursor = i % parks.length;

  // Federal campground availability, oldest checks first, with whatever requests are left.
  const nights = weekendNights(win), long = longNights(win);   // Fri–Sat, and Thu–Sat while Thursday is ahead
  const fed = parks.map(p => ({ p, fid: facilityId(p) })).filter(x => x.fid)
    .filter(x => { const a = data.avail[x.p.id];
      return !a || (!a.none && (!a.status || !a.kinds || !a.layout || (long && !a.long) || Date.now() - Date.parse(a.at) > AVAIL_MAX_AGE)); }) // missing fields = checked before those existed
    .sort((a, b) => (data.avail[a.p.id]?.at || '').localeCompare(data.avail[b.p.id]?.at || ''));
  for (const { p, fid } of fed) {
    const urls = monthUrls(fid, long || nights);
    if (budget < urls.length) break;
    try {
      const months = [];
      for (const u of urls) {
        const r = await fetch(u, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
        budget--;
        if (r.status === 404) { months.length = 0; months.notReservable = true; break; } // no online booking (first-come only)
        if (!r.ok) throw new Error(`${r.status} from Recreation.gov availability`);
        months.push(await r.json());
      }
      data.avail[p.id] = months.notReservable
        ? { none: true, at: new Date().toISOString() }
        : { ...summarizeAvailability(months, nights), long: long ? summarizeAvailability(months, long) : null, at: new Date().toISOString() };
    } catch (err) {
      data.errors = [...(data.errors || []), `${new Date().toISOString()} availability ${p.id}: ${err.message}`].slice(-20);
      if (/^(403|429)/.test(err.message)) break; // being refused or rate limited: stop for this run
    }
  }
  data.updated = new Date().toISOString();
  await env.WX.put('weekend', JSON.stringify(data)); // one write per run keeps us inside the free KV limits
  return { weekend: data.weekend, updated, parksWithForecast: Object.keys(data.parks).length, parksTotal: parks.length };
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });
}

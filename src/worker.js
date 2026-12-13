// Weekend Finder: serves the site, and on a timer fetches National Weather Service
// forecasts for every park and stores one weekend summary file in Workers KV.

import curated from '../public/parks.json';
import { weekendWindow, summarize } from './weather.js';
import { TPWD_CAMPGROUNDS_URL, buildParkList } from './parks.js';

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

    // Manual refresh: /api/refresh?key=YOUR_REFRESH_KEY  (add &rebuild to also rebuild the park list now)
    if (url.pathname === '/api/parks') {
      const { list } = await getParks(env, { build: false });
      return json(list, 200, { 'Cache-Control': 'public, max-age=3600' });
    }

    if (url.pathname === '/api/refresh') {
      if (!env.REFRESH_KEY || url.searchParams.get('key') !== env.REFRESH_KEY) return json({ error: 'Not allowed' }, 403);
      const result = await refresh(env, { rebuildParks: url.searchParams.has('rebuild') });
      return json(result);
    }

    if (url.pathname === '/api/status') {
      const data = await env.WX.get('weekend', { type: 'json' });
      const { list: parks, built } = await getParks(env, { build: false });
      return json({
        parkListBuilt: built,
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

async function nws(url) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/geo+json' } });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).pathname}`);
  return res.json();
}

// The park list: built from Texas Parks and Wildlife's campground layer, stored in KV,
// rebuilt weekly. Falls back to the curated list if the state's service is unavailable.
async function getParks(env, { build = true, force = false } = {}) {
  const stored = await env.WX.get('parks', { type: 'json' });
  const fresh = stored && Date.now() - Date.parse(stored.built) < PARKS_MAX_AGE;
  if (!force && (fresh || (!build && stored))) return { ...stored, rebuilt: false };
  if (!build) return { list: curated, built: null, rebuilt: false };
  try {
    const res = await fetch(TPWD_CAMPGROUNDS_URL, { headers: { 'User-Agent': USER_AGENT } });
    if (!res.ok) throw new Error(`${res.status} from Texas Parks and Wildlife`);
    const body = await res.json();
    const list = buildParkList(body.features, curated);
    if (list.length < 40) throw new Error(`only ${list.length} parks in the state layer`);
    const record = { built: new Date().toISOString(), list };
    await env.WX.put('parks', JSON.stringify(record));
    return { ...record, rebuilt: true };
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
  if (data.weekend !== win.label) {   // a new weekend: start fresh
    data.weekend = win.label;
    data.parks = {};
  }
  data.parks ||= {};
  // Drop parks no longer on the list.
  const ids = new Set(parks.map(p => p.id));
  for (const k of Object.keys(data.parks)) if (!ids.has(k)) delete data.parks[k];
  for (const k of Object.keys(data.grids)) if (!ids.has(k)) delete data.grids[k];

  if (parkInfo.error) data.errors = [...(data.errors || []), `${new Date().toISOString()} park list: ${parkInfo.error}`].slice(-20);

  let budget = REQUESTS_PER_RUN - (parkInfo.rebuilt ? 1 : 0);
  let i = data.cursor || 0;
  let updated = 0;
  for (let n = 0; n < parks.length && budget > 0; n++) {
    const park = parks[i % parks.length];
    try {
      let gridUrl = data.grids[park.id];
      if (!gridUrl) {                  // first time only: find the park's forecast grid square
        if (budget < 2) break;
        const point = await nws(`https://api.weather.gov/points/${park.lat.toFixed(4)},${park.lon.toFixed(4)}`);
        budget--;
        gridUrl = data.grids[park.id] = point.properties.forecastGridData;
      }
      const grid = await nws(gridUrl);
      budget--;
      data.parks[park.id] = { ...summarize(grid, win), at: new Date().toISOString() };
      updated++;
    } catch (err) {
      budget--;
      data.errors = [...(data.errors || []), `${new Date().toISOString()} ${park.id}: ${err.message}`].slice(-20);
    }
    i++;
  }

  data.cursor = i % parks.length;
  data.updated = new Date().toISOString();
  await env.WX.put('weekend', JSON.stringify(data)); // one write per run keeps us inside the free KV limits
  return { weekend: data.weekend, updated, parksWithForecast: Object.keys(data.parks).length, parksTotal: parks.length };
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });
}

// Builds public/federal-campgrounds.json from Recreation.gov's full RIDB data export.
// Run by .github/workflows/federal-campgrounds.yml after it downloads and unzips the export.
//   node scripts/build-federal.mjs <folder with the export's CSV files>
// Keeps campgrounds inside Texas counties, labels the agency, and writes a small JSON file.

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { countyIndex, countyOf, nearestCounty } from '../src/bans.js';
import { COUNTIES_URL } from '../src/bans.js';

// A CSV parser that handles quoted fields with commas, quotes and line breaks.
export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [head, ...data] = rows;
  const h = head.map(s => s.replace(/^﻿/, '').trim());
  return data.map(r => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ''])));
}

// Walk up the organization tree to a top-level agency.
export function agencyFor(orgId, orgs) {
  const seen = new Set();
  let o = orgs.get(String(orgId));
  const names = [];
  while (o && !seen.has(o.OrgID)) {
    seen.add(o.OrgID);
    names.push(`${o.OrgAbbrevName || ''} ${o.OrgName || ''}`);
    o = orgs.get(String(o.OrgParentID || ''));
  }
  const s = names.join(' ').toLowerCase();
  if (/usace|corps of engineers/.test(s)) return 'coe';
  if (/usfs|forest service/.test(s)) return 'usfs';
  if (/\bnps\b|national park service/.test(s)) return 'nps';
  if (/fws|fish and wildlife/.test(s)) return 'fws';
  if (/\bblm\b|land management/.test(s)) return 'blm';
  return 'fed';
}

// Rough Texas outline, used only when the county map can't be reached (the site trims to exact counties later).
const TX = [[-103.04,36.5],[-100,36.5],[-100,34.56],[-99.2,34.4],[-98.1,34.1],[-97,33.85],[-96,33.85],[-95.2,33.9],[-94.48,33.64],[-94.04,33],[-94.04,31.99],[-93.8,31.2],[-93.55,30.5],[-93.84,29.7],[-94.7,29.35],[-95.1,29.1],[-96,28.6],[-96.8,28.2],[-97.2,27.6],[-97.4,26.8],[-97.15,25.95],[-97.6,25.9],[-98.3,26.1],[-99.1,26.5],[-99.5,27.5],[-100.3,28.2],[-100.9,29.3],[-101.6,29.77],[-102.4,29.8],[-102.7,29.6],[-103.1,29],[-103.6,29.2],[-104.3,29.5],[-104.7,30.1],[-105,30.7],[-105.6,31.1],[-106.2,31.5],[-106.65,32],[-103.06,32]];
function roughTexas(lon, lat) {
  let inside = false;
  for (let i = 0, j = TX.length - 1; i < TX.length; j = i++) {
    const [xi, yi] = TX[i], [xj, yj] = TX[j];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside || TX.some(([x, y]) => (x - lon) ** 2 + (y - lat) ** 2 < 0.25 ** 2);
}

// orgEntities: rows of OrgEntities_API_v1.csv (EntityID -> OrgID), the reliable link from a facility to its agency.
// index: county outlines, or null to use the rough outline.
// Campsites people can book for a night on their own: not group, day-use, picnic, staff or parking spots.
export const INDIVIDUAL_OVERNIGHT = s =>
  /^overnight$/i.test(s.TypeOfUse || 'Overnight') &&
  !/group|management|picnic|parking|mooring|day use|equestrian|horse|boat[ -]?in/i.test(s.CampsiteType || '') &&
  !(/shelter/i.test(s.CampsiteType || '') && !/overnight shelter/i.test(s.CampsiteType || ''));

export function siteCounts(campsites) {
  const counts = new Map();
  for (const s of campsites) {
    const id = String(s.FacilityID);
    const c = counts.get(id) || { all: 0, individual: 0 };
    c.all++;
    if (INDIVIDUAL_OVERNIGHT(s)) c.individual++;
    counts.set(id, c);
  }
  return counts;
}

export function buildFederal(facilities, organizations, index, orgEntities = [], campsites = []) {
  const orgs = new Map(organizations.map(o => [String(o.OrgID), o]));
  const counts = siteCounts(campsites);
  const owner = new Map(orgEntities.map(e => [String(e.EntityID), String(e.OrgID)]));
  const out = [];
  for (const f of facilities) {
    if (!/^campground$/i.test(f.FacilityTypeDescription || '')) continue;
    if (/^false$/i.test(f.Enabled || '')) continue;
    const lat = +f.FacilityLatitude, lon = +f.FacilityLongitude;
    if (!(lat > 25.5 && lat < 37 && lon > -107 && lon < -93)) continue;   // quick box first
    // Inside a Texas county, or, only along the Rio Grande (south of 32°N, west of 97°W), within ~15 miles of one:
    // the simplified county outlines can leave river campgrounds like Big Bend's Cottonwood just outside. Elsewhere
    // the nearest-county fallback pulled in Oklahoma and Arkansas campgrounds across the Red River (Lake Texoma, Millwood).
    const county = index ? (countyOf(index, lon, lat) || (lat < 32 && lon < -97 ? nearestCounty(index, lon, lat) : null)) : null;
    if (index ? !county : !roughTexas(lon, lat)) continue;               // Texas only
    const c = counts.get(String(f.FacilityID));
    if (c && c.individual === 0) continue;   // day-use, group-only or picnic areas: nothing to book for a night
    out.push({
      FacilityID: String(f.FacilityID),
      FacilityName: f.FacilityName,
      FacilityTypeDescription: 'Campground',
      FacilityLatitude: +lat.toFixed(5),
      FacilityLongitude: +lon.toFixed(5),
      Reservable: /^true$/i.test(f.Reservable || ''),
      agency: agencyFor(owner.get(String(f.FacilityID)) || f.ParentOrgID, orgs),
      sites: c ? c.individual : null,          // individual overnight sites (null when the export lists none)
      county
    });
  }
  return dedupe(out).sort((a, b) => a.FacilityName.localeCompare(b.FacilityName));
}

// Recreation.gov sometimes lists one campground twice: an old first-come record next to the bookable one
// (Mustang - Bear Creek next to Bear Creek), or two records with the same name (Sanford Yake, Tejas Wilderness).
// Within half a mile, drop a non-reservable record when a reservable one is there or the names match.
export function dedupe(list) {
  const norm = n => n.toLowerCase().replace(/\(.*?\)|\bcampgrounds?\b|\bpark\b|[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const mi = (a, b) => 69 * Math.hypot(a.FacilityLatitude - b.FacilityLatitude, (a.FacilityLongitude - b.FacilityLongitude) * Math.cos(a.FacilityLatitude * Math.PI / 180));
  const rank = x => [x.Reservable ? 1 : 0, x.sites || 0, -Number(x.FacilityID)];
  const better = (a, b) => { const ra = rank(a), rb = rank(b); for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] > rb[i]; return false; };
  return list.filter(x => x.Reservable || !list.some(y => y !== x && mi(x, y) < 0.5 && (y.Reservable || norm(y.FacilityName) === norm(x.FacilityName)) && better(y, x)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2] || 'ridb';
  const files = readdirSync(dir, { recursive: true }).map(String);
  const find = re => { const f = files.find(n => re.test(n.split('/').pop())); if (!f) throw new Error(`No file matching ${re} in ${dir}: ${files.join(', ')}`); return join(dir, f); };
  const facilities = parseCsv(readFileSync(find(/^Facilities.*\.csv$/i), 'utf8'));
  const organizations = parseCsv(readFileSync(find(/^Organizations.*\.csv$/i), 'utf8'));
  const orgEntities = parseCsv(readFileSync(find(/^OrgEntities.*\.csv$/i), 'utf8'));
  const campsites = parseCsv(readFileSync(find(/^Campsites_.*\.csv$/i), 'utf8'));
  let index = null;
  try {
    const res = await fetch(COUNTIES_URL, { headers: { 'User-Agent': '(weekend-finder, https://github.com/bpresley321/weekend-finder)' } });
    if (!res.ok) throw new Error(`${res.status} from the county map`);
    index = countyIndex((await res.json()).features);
    if (index.length < 200) throw new Error(`only ${index.length} counties in the county map`);
  } catch (err) {
    console.warn(`County map unavailable (${err.message}); using the rough Texas outline. The site matches exact counties.`);
    index = null;
  }
  const list = buildFederal(facilities, organizations, index, orgEntities, campsites);
  if (list.length < 50) throw new Error(`only ${list.length} Texas campgrounds found; not saving`);
  writeFileSync('public/federal-campgrounds.json', '[\n' + list.map(x => JSON.stringify(x)).join(',\n') + '\n]\n');
  const by = list.reduce((a, x) => ({ ...a, [x.agency]: (a[x.agency] || 0) + 1 }), {});
  console.log(`Saved ${list.length} Texas campgrounds from ${facilities.length} facilities:`, by);
}

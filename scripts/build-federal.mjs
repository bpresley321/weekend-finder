// Builds public/federal-campgrounds.json from Recreation.gov's full RIDB data export.
// Run by .github/workflows/federal-campgrounds.yml after it downloads and unzips the export.
//   node scripts/build-federal.mjs <folder with the export's CSV files>
// Keeps campgrounds inside Texas counties, labels the agency, and writes a small JSON file.

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { countyIndex, countyOf } from '../src/bans.js';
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

export function buildFederal(facilities, organizations, index) {
  const orgs = new Map(organizations.map(o => [String(o.OrgID), o]));
  const out = [];
  for (const f of facilities) {
    if (!/^campground$/i.test(f.FacilityTypeDescription || '')) continue;
    if (/^false$/i.test(f.Enabled || '')) continue;
    const lat = +f.FacilityLatitude, lon = +f.FacilityLongitude;
    if (!(lat > 25.5 && lat < 37 && lon > -107 && lon < -93)) continue;   // quick box first
    const county = countyOf(index, lon, lat);
    if (!county) continue;                                                // Texas only
    out.push({
      FacilityID: String(f.FacilityID),
      FacilityName: f.FacilityName,
      FacilityTypeDescription: 'Campground',
      FacilityLatitude: +lat.toFixed(5),
      FacilityLongitude: +lon.toFixed(5),
      Reservable: /^true$/i.test(f.Reservable || ''),
      agency: agencyFor(f.ParentOrgID, orgs),
      county
    });
  }
  return out.sort((a, b) => a.FacilityName.localeCompare(b.FacilityName));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2] || 'ridb';
  const files = readdirSync(dir, { recursive: true }).map(String);
  const find = re => { const f = files.find(n => re.test(n.split('/').pop())); if (!f) throw new Error(`No file matching ${re} in ${dir}: ${files.join(', ')}`); return join(dir, f); };
  const facilities = parseCsv(readFileSync(find(/^Facilities.*\.csv$/i), 'utf8'));
  const organizations = parseCsv(readFileSync(find(/^Organizations.*\.csv$/i), 'utf8'));
  const res = await fetch(COUNTIES_URL, { headers: { 'User-Agent': '(weekend-finder, https://github.com/bpresley321/weekend-finder)' } });
  if (!res.ok) throw new Error(`${res.status} from the county map`);
  const index = countyIndex((await res.json()).features);
  if (index.length < 200) throw new Error(`only ${index.length} counties in the county map`);
  const list = buildFederal(facilities, organizations, index);
  if (list.length < 50) throw new Error(`only ${list.length} Texas campgrounds found; not saving`);
  writeFileSync('public/federal-campgrounds.json', '[\n' + list.map(x => JSON.stringify(x)).join(',\n') + '\n]\n');
  const by = list.reduce((a, x) => ({ ...a, [x.agency]: (a[x.agency] || 0) + 1 }), {});
  console.log(`Saved ${list.length} Texas campgrounds from ${facilities.length} facilities:`, by);
}

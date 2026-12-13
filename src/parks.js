// Builds the park list from Texas Parks and Wildlife's public campground layer,
// merged with our hand-curated details (region, popularity, highlights, Army COE parks).

export const TPWD_CAMPGROUNDS_URL =
  'https://services1.arcgis.com/1mtXwieMId59thmg/ArcGIS/rest/services/Texas_State_Parks_Public_Areas/FeatureServer/2/query' +
  '?where=1%3D1&outFields=ParkName,Campground&returnGeometry=true&outSR=4326&f=json&resultRecordCount=2000';

// Designated Dark Sky Parks and Sanctuaries in the state park system.
const DARK = new Set(['big bend ranch', 'copper breaks', 'devils river', 'enchanted rock', 'south llano river']);
// State Natural Areas (everything else in the layer is a state park).
const SNA = new Set(['enchanted rock', 'lost maples', 'hill country', 'government canyon', 'devils river']);
// Rough popularity, 1 (little known) to 5 (famous), for parks not in the curated list. Default 3.
const POP = {
  'palo duro canyon': 5, 'balmorhea': 5, 'garner': 5, 'caddo lake': 4, 'davis mountains': 4, 'caprock canyons': 4,
  'hueco tanks': 4, 'galveston island': 4, 'monahans sandhills': 3, 'franklin mountains': 3, 'big bend ranch': 2,
  'devils river': 1, 'kickapoo cavern': 1, 'fort boggy': 1, 'atlanta': 1, 'lake colorado city': 1, 'san angelo': 2,
  'seminole canyon': 2, 'copper breaks': 2, 'lake arrowhead': 2, 'abilene': 2, 'daingerfield': 2, 'mission tejas': 2,
  'martin creek lake': 2, 'lake bob sandlin': 2, 'cooper lake': 2, 'falcon': 1, 'lake casa blanca international': 2,
  'village creek': 2, 'sea rim': 2, 'sheldon lake': 2, 'goliad': 2, 'fort richardson': 2
};

// Region fixes where the location rule guesses wrong.
const REGION = { 'san angelo': 'pp' };

// "Lake Somerville - Birch Creek Unit" -> "lake somerville"; "Colorado Bend State Park" -> "colorado bend"
export function baseKey(name) {
  return name.toLowerCase()
    .replace(/^world birding center\s*-\s*/, '')
    .split(' - ')[0]
    .replace(/\b(state park|state natural area|state historic site)\b.*$/, '')
    .replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const hash = s => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

// Approximate Texas Parks and Wildlife travel region from location.
export function regionFor(lon, lat) {
  if (lon <= -101.5 && lat < 32.2) return 'bb';                 // Big Bend Country
  if (lat >= 32.2 && lon <= -98.8) return 'pp';                 // Panhandle Plains
  if (lon >= -95.9 && lat >= 29.9) return 'pw';                 // Piney Woods
  if (lat < 30.1 && lon > -97.8 && (lon > -96.6 || lat < 28.7)) return 'gc'; // Gulf Coast
  if (lat < 29.4) return 'st';                                  // South Texas Plains
  if (lon >= -100.5 && lon <= -97.9 && lat >= 29.4 && lat <= 31.3) return 'hc'; // Hill Country
  if (lon < -100.5) return 'bb';
  return 'pl';                                                  // Prairies & Lakes
}

function displayName(raw) {
  let name = raw.replace(/ Un$/, ' Unit').replace(/^World Birding Center - /, '');
  const [main, unit] = name.split(' - ');
  const key = baseKey(main);
  const kind = SNA.has(key) ? 'State Natural Area' : 'State Park';
  let base = main.replace(/,/g, '');
  if (/Trailway$/.test(base)) return base.replace(/Trailway$/, 'State Park Trailway');
  base = `${base} ${kind}`;
  return unit ? `${base} – ${unit}` : base;
}

// features: the TPWD layer's features ({attributes:{ParkName}, geometry:{x,y}})
// curated: our hand-made list (public/parks.json)
export function buildParkList(features, curated) {
  const groups = new Map();
  for (const f of features || []) {
    const raw = f.attributes?.ParkName?.trim();
    const g = f.geometry;
    if (!raw || !g || !isFinite(g.x) || !isFinite(g.y)) continue;
    if (!groups.has(raw)) groups.set(raw, []);
    groups.get(raw).push([g.x, g.y]);
  }
  const byKey = new Map(curated.filter(c => !c.corps).map(c => [baseKey(c.name), c]));
  const out = [];
  for (const [raw, pts] of groups) {
    const lon = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const lat = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const key = baseKey(raw);
    const c = byKey.get(key);
    const h = hash(raw);
    out.push({
      id: slug(raw.replace(/ Un$/, ' Unit')),
      name: displayName(raw),
      lon: +lon.toFixed(4), lat: +lat.toFixed(4),
      r: c?.r || REGION[key] || regionFor(lon, lat),
      corps: false,
      type: SNA.has(key) ? 'sna' : 'state',
      sna: SNA.has(key),
      pop: c?.pop ?? POP[key] ?? 3,
      dark: DARK.has(key),
      sites: c?.sites ?? (h % 13 === 0 ? 0 : 2 + (h % 12)),   // sample until we have real availability
      ban: c?.ban ?? false,                                   // sample until we pull burn bans
      hi: c?.hi || '',
      curated: !!c
    });
  }
  // Army COE campgrounds aren't in the state layer; keep our curated ones.
  for (const c of curated) if (c.corps) out.push({ ...c, type: 'coe', sna: false, curated: true, book: 'https://www.recreation.gov/' });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- Federal campgrounds from Recreation.gov's RIDB API ----------
// Docs: https://ridb.recreation.gov/docs  (needs a free API key, sent as the "apikey" header)

export const RIDB_PAGE = 50;
export const ridbUrl = offset =>
  `https://ridb.recreation.gov/api/v1/facilities?state=TX&full=true&limit=${RIDB_PAGE}&offset=${offset}`;

const TYPE_POP = { coe: 2, usfs: 2, nps: 5, fws: 2, blm: 2, fed: 3 };

// Which agency runs a facility, from its organization record or name.
export function agencyOf(f) {
  if (f.agency) return f.agency; // already labeled (from the full export)
  const org = (f.ORGANIZATION || []).map(o => `${o.OrgAbbrevName || ''} ${o.OrgName || ''}`).join(' ');
  const s = `${org} ${f.FacilityName || ''}`.toLowerCase();
  if (/usace|corps of engineers/.test(s)) return 'coe';
  if (/usfs|forest service|national forest|grassland/.test(s)) return 'usfs';
  if (/\bnps\b|national park|national seashore|national recreation area/.test(s)) return 'nps';
  if (/fish and wildlife|usfws/.test(s)) return 'fws';
  if (/\bblm\b|land management/.test(s)) return 'blm';
  return 'fed';
}

const SMALL = new Set(['a', 'an', 'and', 'at', 'of', 'on', 'the', 'to', 'in']);
export function titleCase(name) {
  return name.toLowerCase().replace(/\s+/g, ' ').trim()
    .replace(/\b([a-z])([a-z']*)/g, (w, a, b, i) => (i > 0 && SMALL.has(w) ? w : a.toUpperCase() + b))
    .replace(/\b(Coe|Usace|Nps|Usfs|Rv|Ii|Iii)\b/g, m => m.toUpperCase())
    .replace(/\bMc([a-z])/g, (m, c) => 'Mc' + c.toUpperCase());
}

const km = (a, b, c, d) => {
  const r = Math.PI / 180, x = Math.sin((d - b) * r / 2) ** 2 + Math.cos(b * r) * Math.cos(d * r) * Math.sin((c - a) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
};

// Turn RIDB facilities into park records. Only campgrounds with a location in Texas.
export function ridbParks(facilities, curated) {
  const corps = curated.filter(c => c.corps);
  const out = [], seen = new Set();
  for (const f of facilities || []) {
    const lat = +f.FacilityLatitude, lon = +f.FacilityLongitude;
    if (!/campground/i.test(f.FacilityTypeDescription || '')) continue;
    // Recreation.gov files reservable picnic shelters and day-use areas as campgrounds too.
    const nm = f.FacilityName || '';
    if (/pavilion|shelter|day use|day-use|picnic|boat ramp|marina/i.test(nm) && !/camp/i.test(nm)) continue;
    if (seen.has(String(f.FacilityID))) continue;
    seen.add(String(f.FacilityID));
    if (!(lat > 25.8 && lat < 36.6 && lon > -106.7 && lon < -93.5)) continue;
    const type = agencyOf(f);
    const name = titleCase(f.FacilityName || 'Campground')
      .replace(/\s*\(Tx\)\s*$/i, '')          // "Hickory Creek (Tx)" -> "Hickory Creek"
      .replace(/,\s*Tx\)\s*$/i, ')')           // "Cottonwood (Big Bend, Tx)" -> "Cottonwood (Big Bend)"
      .trim();
    // Match a hand-curated Army COE park (same name start, within 15 km) to keep its highlight and popularity.
    const c = type === 'coe' && corps.find(p => {
      const short = p.name.split(/ Park,|,/)[0].toLowerCase();
      return km(p.lon, p.lat, lon, lat) < 15 && name.toLowerCase().startsWith(short);
    });
    const h = hash(String(f.FacilityID));
    out.push({
      id: c?.id || `ridb-${f.FacilityID}`,
      name: c?.name || name,
      lon: +lon.toFixed(4), lat: +lat.toFixed(4),
      r: c?.r || regionFor(lon, lat),
      corps: type === 'coe',
      type,
      sna: false,
      pop: c?.pop ?? TYPE_POP[type],
      dark: false,
      sites: c?.sites ?? (h % 13 === 0 ? 0 : 2 + (h % 12)),  // sample until we have real availability
      ban: c?.ban ?? false,
      hi: c?.hi || '',
      book: `https://www.recreation.gov/camping/campgrounds/${f.FacilityID}`,
      curated: !!c
    });
  }
  return out;
}

// Combine the state list with federal campgrounds. Curated COE parks that RIDB doesn't
// cover stay in; ones it does cover are replaced by the RIDB record (which keeps their details).
export function mergeFederal(stateList, federal, curated) {
  // Recreation.gov is the authority for Army COE parks: once it returns a real list, our
  // hand-entered COE parks are dropped unless one was matched (and so is already in `federal`).
  const ids = new Set(federal.map(p => p.id));
  const keep = stateList.filter(p => !p.corps || (federal.length < 20 && !ids.has(p.id)));
  return [...keep, ...federal].sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- Sweep Texas by location (Recreation.gov's state filter misses many facilities) ----------
// Overlapping circles, ~100 miles in radius, covering the state's bounding box.
export const GEO_RADIUS = 100;
export function geoTiles() {
  const tiles = [];
  for (let lat = 26.5; lat <= 36.6; lat += 2) {
    for (let lon = -106.0; lon <= -93.4; lon += 2.3) tiles.push({ lat: +lat.toFixed(2), lon: +lon.toFixed(2) });
  }
  return tiles;
}
export const ridbGeoUrl = (t, offset) =>
  `https://ridb.recreation.gov/api/v1/facilities?latitude=${t.lat}&longitude=${t.lon}&radius=${GEO_RADIUS}&full=true&limit=${RIDB_PAGE}&offset=${offset}`;

// Keep only what we need from a facility, so the in-progress sweep stays small.
export function slimFacility(f) {
  return {
    FacilityID: String(f.FacilityID),
    FacilityName: f.FacilityName,
    FacilityTypeDescription: f.FacilityTypeDescription,
    FacilityLatitude: f.FacilityLatitude,
    FacilityLongitude: f.FacilityLongitude,
    ORGANIZATION: (f.ORGANIZATION || []).map(o => ({ OrgAbbrevName: o.OrgAbbrevName, OrgName: o.OrgName }))
  };
}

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
  for (const c of curated) if (c.corps) out.push({ ...c, sna: false, curated: true });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

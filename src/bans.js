// County burn bans from the Texas A&M Forest Service's RSS feed, and matching parks to counties.

export const BURN_BAN_FEED = 'https://tfsfrp.tamu.edu/WILDFIRES/BURNBAN.XML';
export const BURN_BAN_PAGE = 'https://tfsweb.tamu.edu/wildfire-and-other-disasters/burn-bans-and-information/';

// Texas county outlines (Texas A&M Forest Service), simplified, in longitude/latitude.
export const COUNTIES_URL =
  'https://twcgis.tamu.edu/arcgis/rest/services/FireDanger/FireDangerMaps/MapServer/0/query' +
  '?where=1%3D1&outFields=NAME,STATE_NAME&returnGeometry=true&outSR=4326&maxAllowableOffset=0.003&f=json';

// The feed is sent as UTF-16 (a byte-order mark, then two bytes per character). Turn raw bytes into text.
export function decodeFeed(buffer) {
  const b = new Uint8Array(buffer);
  const utf16 = (le, start) => {
    let out = '';
    for (let i = start; i + 1 < b.length; i += 2) out += String.fromCharCode(le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]);
    return out;
  };
  if (b[0] === 0xFF && b[1] === 0xFE) return utf16(true, 2);
  if (b[0] === 0xFE && b[1] === 0xFF) return utf16(false, 2);
  if (b.length > 3 && b[1] === 0 && b[3] === 0) return utf16(true, 0);    // UTF-16LE without a mark
  return new TextDecoder('utf-8').decode(b);
}

const decode = s => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

// Feed item: title "79 Texas Burn Bans - 12/11/2026 4:00:27 PM", description "ARCHER, ARMSTRONG, ...".
export function parseBurnBans(xml) {
  const text = String(xml);
  const item = /<item[\s>][\s\S]*?<\/item>/i.exec(text)?.[0] || text;
  const title = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(item)?.[1] || '').trim();
  // County names are upper case and comma separated. Look in the item's description first,
  // then anywhere in the feed (decoded twice, in case the list is escaped HTML), and take the longest run.
  const plain = t => decode(decode(t)).replace(/<[^>]+>/g, ' ');
  const desc = /<description[^>]*>([\s\S]*?)<\/description>/gi;
  const places = [];
  for (let m; (m = desc.exec(item));) places.push(plain(m[1]));
  places.push(plain(item), plain(text));
  const RUN = /[A-Z][A-Z .'-]*[A-Z](?:\s*,\s*[A-Z][A-Z .'-]*[A-Z])+/g;
  let best = '';
  for (const p of places) for (const r of p.match(RUN) || []) if (r.length > best.length) best = r;
  const list = best.split(',').map(s => s.trim().replace(/\s+/g, ' ')).filter(s => s.length > 1);
  const head = /(\d+)\s+Texas Burn Bans?\s*-\s*([^<]+)/i.exec(title) || /(\d+)\s+Texas Burn Bans?\s*-\s*([^<]+?)(?:<|$)/im.exec(plain(text));
  const count = head ? +head[1] : NaN;
  const asOf = head ? head[2].trim() : null;
  if (count === 0) return { asOf, counties: [] };
  const sample = () => ` (received ${text.length} characters, starting: ${text.slice(0, 160).replace(/\s+/g, ' ')})`;
  if (!list.length) throw new Error('no county list found in the burn ban feed' + sample());
  if (Number.isFinite(count) && Math.abs(count - list.length) > 2) {
    throw new Error(`burn ban feed says ${count} counties but lists ${list.length}` + sample());
  }
  return { asOf, counties: list };
}

// County outlines -> a lookup that finds the county for a point.
export function countyIndex(features) {
  return (features || [])
    .filter(f => f.geometry?.rings?.length && (!f.attributes?.STATE_NAME || /texas/i.test(f.attributes.STATE_NAME)))
    .map(f => {
      const rings = f.geometry.rings;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const r of rings) for (const [x, y] of r) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      return { name: String(f.attributes.NAME).toUpperCase(), rings, box: [x0, y0, x1, y1] };
    });
}

function inRings(rings, x, y) {
  let inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

export function countyOf(index, lon, lat) {
  for (const c of index) {
    const [x0, y0, x1, y1] = c.box;
    if (lon < x0 || lon > x1 || lat < y0 || lat > y1) continue;
    if (inRings(c.rings, lon, lat)) return c.name;
  }
  return null;
}

// For points just outside every outline (a shoreline campground, a simplified border),
// use the county with the closest boundary point.
export function nearestCounty(index, lon, lat) {
  let best = null, bd = Infinity;
  for (const c of index) for (const r of c.rings) for (const [x, y] of r) {
    const d = (x - lon) ** 2 + (y - lat) ** 2;
    if (d < bd) { bd = d; best = c.name; }
  }
  return bd < 0.05 ? best : null; // within roughly 15 miles
}

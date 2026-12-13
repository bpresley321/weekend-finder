// County burn bans from the Texas A&M Forest Service's RSS feed, and matching parks to counties.

export const BURN_BAN_FEED = 'https://tfsfrp.tamu.edu/WILDFIRES/BURNBAN.XML';
export const BURN_BAN_PAGE = 'https://tfsweb.tamu.edu/wildfire-and-other-disasters/burn-bans-and-information/';

// Texas county outlines (Texas A&M Forest Service), simplified, in longitude/latitude.
export const COUNTIES_URL =
  'https://twcgis.tamu.edu/arcgis/rest/services/FireDanger/FireDangerMaps/MapServer/0/query' +
  '?where=1%3D1&outFields=NAME,STATE_NAME&returnGeometry=true&outSR=4326&maxAllowableOffset=0.003&f=json';

const decode = s => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

// Feed item: title "79 Texas Burn Bans - 12/11/2026 4:00:27 PM", description "ARCHER, ARMSTRONG, ...".
export function parseBurnBans(xml) {
  const item = /<item[\s>][\s\S]*?<\/item>/i.exec(xml)?.[0] || xml;
  const title = decode(/<title>([\s\S]*?)<\/title>/i.exec(item)?.[1] || '').trim();
  const desc = decode(/<description>([\s\S]*?)<\/description>/i.exec(item)?.[1] || '').replace(/<[^>]+>/g, ' ');
  // County names are upper case and comma separated. Pull the longest such run.
  const runs = desc.match(/[A-Z][A-Z .'-]*[A-Z](?:\s*,\s*[A-Z][A-Z .'-]*[A-Z])*/g) || [];
  const list = (runs.sort((a, b) => b.length - a.length)[0] || '')
    .split(',').map(s => s.trim().replace(/\s+/g, ' ')).filter(s => s.length > 1);
  const count = +(/^(\d+)/.exec(title)?.[1] ?? NaN);
  const asOf = /-\s*(\d{1,2}\/\d{1,2}\/\d{4}[^<]*)$/.exec(title)?.[1]?.trim() || null;
  if (Number.isFinite(count) && count === 0) return { asOf, counties: [] };
  if (!list.length) throw new Error('no county list found in the burn ban feed');
  if (Number.isFinite(count) && Math.abs(count - list.length) > 2) {
    throw new Error(`burn ban feed says ${count} counties but lists ${list.length}`);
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

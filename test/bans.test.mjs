import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBurnBans, countyIndex, countyOf } from '../src/bans.js';

// Shaped like the Forest Service feed (the text the owner saw in a browser, as RSS).
const LIST = 'ARCHER, ARMSTRONG, ATASCOSA, BAILEY, BAYLOR, BEXAR, BREWSTER, BRISCOE, BROOKS, CARSON, CASTRO, CHILDRESS, COCHRAN, COLLINGSWORTH, COTTLE, CRANE, CROSBY, CULBERSON, DELTA, DICKENS, DIMMIT, DONLEY, DUVAL, EDWARDS, EL PASO, FOARD, FRANKLIN, FRIO, GARZA, GLASSCOCK, GRAY, HALE, HANSFORD, HEMPHILL, HIDALGO, HOPKINS, HUDSPETH, JEFF DAVIS, JIM HOGG, JIM WELLS, KARNES, KENT, KING, KINNEY, KNOX, LAMB, LAMPASAS, LA SALLE, MARTIN, OCHILTREE, OLDHAM, PRESIDIO, RANDALL, REAGAN, REAL, REEVES, ROBERTS, SCHLEICHER, SHACKELFORD, SHERMAN, STARR, SUTTON, TAYLOR, TERRELL, TERRY, THROCKMORTON, TOM GREEN, UPTON, WARD, WEBB, WHEELER, WILBARGER, WILLACY, WILSON, WINKLER, WISE, YOAKUM, ZAPATA, ZAVALA';
const FEED = `<?xml version="1.0"?><rss version="2.0"><channel><title>Texas Burn Bans</title><link>http://tfsweb.tamu.edu/main/default.aspx?dept=frp</link><description>Texas Burn Bans</description>
<item><title>79 Texas Burn Bans - 12/11/2026 4:00:27 PM</title><link>http://tfsfrp.tamu.edu/wildfires/DecBan.png</link><description>${LIST}</description><author>burnban@tfs.tamu.edu</author><guid>121126160027</guid></item></channel></rss>`;

test('reads the burn ban feed', () => {
  const b = parseBurnBans(FEED);
  assert.equal(b.counties.length, 79);
  assert.equal(b.asOf, '12/11/2026 4:00:27 PM');
  assert.ok(b.counties.includes('JEFF DAVIS'));
  assert.ok(b.counties.includes('TOM GREEN'));
  assert.ok(b.counties.includes('LA SALLE'));
});

test('handles CDATA and no bans', () => {
  assert.equal(parseBurnBans(FEED.replace(`<description>${LIST}`, `<description><![CDATA[${LIST}]]>`)).counties.length, 79);
  assert.deepEqual(parseBurnBans('<item><title>0 Texas Burn Bans - 1/2/2027 8:00 AM</title><description></description></item>').counties, []);
});

test('rejects a feed whose count and list disagree', () => {
  assert.throws(() => parseBurnBans(FEED.replace('79 Texas', '20 Texas')));
});

test('finds the county for a point', () => {
  const idx = countyIndex([
    { attributes: { NAME: 'Travis', STATE_NAME: 'Texas' }, geometry: { rings: [[[-98, 30], [-97.4, 30], [-97.4, 30.6], [-98, 30.6], [-98, 30]]] } },
    { attributes: { NAME: 'Jeff Davis', STATE_NAME: 'Texas' }, geometry: { rings: [[[-104.5, 30.3], [-103.5, 30.3], [-103.5, 31], [-104.5, 31], [-104.5, 30.3]]] } }
  ]);
  assert.equal(countyOf(idx, -97.74, 30.27), 'TRAVIS');
  assert.equal(countyOf(idx, -103.94, 30.6), 'JEFF DAVIS');
  assert.equal(countyOf(idx, -95, 30), null);
});

test('reads escaped HTML and lists outside the description', () => {
  const esc = FEED.replace(`<description>${LIST}</description>`, `<description>&lt;p&gt;${LIST.replace(/, /g, ',&lt;br/&gt; ')}&lt;/p&gt;</description>`);
  assert.equal(parseBurnBans(esc).counties.length, 79);
  const other = FEED.replace(`<description>${LIST}</description>`, `<description>Map</description><content>${LIST}</content>`);
  assert.equal(parseBurnBans(other).counties.length, 79);
});

test('explains what it received when the list is missing', () => {
  assert.throws(() => parseBurnBans('<html><body>Access denied</body></html>'), /starting: <html><body>Access denied/);
});

import { decodeFeed } from '../src/bans.js';

test('reads the feed as the server sends it: UTF-16 with a byte-order mark', () => {
  const xml = "<?xml version='1.0' encoding='utf-16'?> " + FEED.replace(/^<\?xml[^>]*\?>/, '');
  const bytes = new Uint8Array(2 + xml.length * 2);
  bytes[0] = 0xFF; bytes[1] = 0xFE;
  for (let i = 0; i < xml.length; i++) { bytes[2 + i * 2] = xml.charCodeAt(i) & 255; bytes[3 + i * 2] = xml.charCodeAt(i) >> 8; }
  const b = parseBurnBans(decodeFeed(bytes.buffer));
  assert.equal(b.counties.length, 79);
  assert.equal(b.asOf, '12/11/2026 4:00:27 PM');
  assert.equal(decodeFeed(new TextEncoder().encode(FEED).buffer).length, FEED.length); // plain UTF-8 still works
});

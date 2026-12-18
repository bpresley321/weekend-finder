// The one scoring method for Camp This Weekend.
// The site (index.html), the review table, and the social/email picks (/api/picks in src/worker.js)
// all load this file, so what we post, email and show on the site is ranked the same way.
// Plain script (no import/export) so a browser <script> tag and the Worker can both load it;
// everything is on globalThis.CTWScore.
(function () {
// A park has a usable forecast when every night low is known and at least one day high is.
const live = L => !!(L && L.lo && L.lo.every(v => v != null) && L.hi && L.hi.some(v => v != null));

// Weather record for scoring. thu: long weekend, fold Thursday night (5 p.m. Thu to noon Fri) into the lows, rain, wind and sky.
const fromLive = (L, thu) => {
  const h = L.hi.filter(v => v != null), w = { hi: L.hi.map(v => v ?? Math.max(...h)), lo: L.lo, rain: L.rain ?? 0, ovr: L.ovr ?? 0, gust: L.gust ?? L.wind ?? 10, wind: L.wind, cloud: L.cloud ?? 30 };
  if (thu && L.thu && L.thu.lo != null) {
    const t = L.thu, mean = (a, b) => a == null ? b : b == null ? a : (a * 2 + b) / 3;
    w.lo = [t.lo, ...w.lo]; w.rain = Math.max(w.rain, t.rain ?? 0); w.ovr = Math.max(w.ovr, t.rain ?? 0); w.gust = Math.max(w.gust, t.gust ?? 0); w.wind = mean(w.wind, t.wind); w.cloud = mean(w.cloud, t.cloud);
  }
  return w;
};

const cl = v => Math.max(0, Math.min(100, v));
const sLow = t => { let s; if (t >= 45 && t <= 70) s = 100 - Math.abs(t - 57) * .8; else if (t < 45) { s = 90.4 - (45 - t) * 3.5; if (t < 32) s -= (32 - t) * 3; } else s = 89.6 - (t - 70) * 4; return cl(s); };
const sDay = h => cl(h > 88 ? 80.8 - (h - 88) * 3 : 100 - Math.abs(h - 72) * 1.2);
const WT = { tent: { rain: .35, low: .25, wind: .15, day: .15, sky: .10 }, rv: { rain: .20, low: .10, wind: .20, day: .30, sky: .20 } };
WT.all = Object.fromEntries(Object.keys(WT.tent).map(k => [k, (WT.tent[k] + WT.rv[k]) / 2]));
const chill = (t, v) => t <= 50 && v > 3 ? Math.round(35.74 + .6215 * t - 35.75 * v ** .16 + .4275 * t * v ** .16) : t;

// Weather score, 0 to 100.
const weather = (w, type = 'all') => {
  const lo0 = Math.min(...w.lo), fl = chill(lo0, w.wind ?? w.gust * .6), lo = type === 'rv' ? lo0 : type === 'tent' ? fl : (lo0 + fl) / 2, hi = w.hi.reduce((a, b) => a + b, 0) / 3, maxHi = Math.max(...w.hi);
  const s = { rain: cl(100 - w.rain * 1.4 - w.ovr * .4), low: sLow(lo), wind: cl(100 - Math.max(0, w.gust - 10) * 2.5), day: sDay(hi), sky: cl(100 - w.cloud * .6) };
  let t = Object.keys(s).reduce((a, k) => a + s[k] * WT[type][k], 0);
  if (maxHi >= 95 && lo > 72) t -= 15;
  if (w.gust >= 40) t = Math.min(t, 40);
  return t;
};

// Quality, hand-rated 1 to 3 in the review table (public/ratings.json holds first-pass drafts):
// 3 = a standout campground +4, 2 = solid 0, 1 = skip it −10. Not rated yet: 0.
const qAdj = q => q === 3 ? 4 : q === 1 ? -10 : 0;
const rated = p => p.q === 1 || p.q === 2 || p.q === 3;
// Lesser-known: famous parks −8 ... little-known +8 (popularity 1 to 5). The boost only goes to parks
// rated 2 or 3, so a campground nobody has checked can't climb just for being quiet.
const lkAdj = (pop, q) => { const n = Math.round((3 - (pop ?? 3)) * 4); return n > 0 && !(q >= 2) ? 0 : n; };
// Open sites, where we have real availability: a few or plenty 0, one or two −6, one night only −10, first-come only −4.
// No data (state parks for now) adds nothing. Booked campgrounds show as Full instead of a score.
// The +4 for 6+ open sites is off until state parks have live availability too (Ben, Dec 16, 2026): only federal
// campgrounds could earn it, so it ranked by park type rather than quality. Aspira refused automated access (Dec 17, 2026),
// so this stays blocked unless a permitted source appears. If one does, re-weight
// availability for everyone (likely relative to campground size) — see "Open to-dos" in CLAUDE.md.
const PLENTY_BONUS = 0;
const avAdj = p => !p.real || !['open', 'firstcome'].includes(p.avst) ? 0 : p.sites >= 6 ? PLENTY_BONUS : p.sites >= 3 ? 0 : p.sites > 0 ? -6 : p.any > 0 ? -10 : p.fcfs ? -4 : 0;
// Social posts and the email only use parks rated 2 or 3.
const shareable = p => p.q >= 2;

const miles = (a, b, c, d) => { const r = Math.PI / 180, x = Math.sin((d - b) * r / 2) ** 2 + Math.cos(b * r) * Math.cos(d * r) * Math.sin((c - a) * r / 2) ** 2; return 7918 * Math.asin(Math.sqrt(x)); };
const driveHours = miles => miles * 1.25 / 55; // straight-line miles, road factor 1.25, 55 mph average

// Put this weekend's forecast, open sites and burn ban onto a park (from the /api/weekend record).
const applyWeekend = (p, L, { thu = false, bans = null } = {}) => {
  const x = L && L.parks && L.parks[p.id];
  p.live = live(x);
  if (p.live) p.w = fromLive(x, thu);
  let a = L && L.avail && L.avail[p.id]; if (thu && a && !a.none) a = a.long || null; // not yet checked for Thursday: no data
  p.walkup = !!(a && a.none); p.real = !!a && !a.none; p.sites = p.real ? a.both : null; p.any = p.real ? a.any : 0; p.fcfs = p.real ? a.fcfs : 0; p.kinds = p.real ? a.kinds : null;
  p.avst = p.real ? (a.status || (a.both || a.any ? 'open' : a.fcfs ? 'firstcome' : 'unknown')) : null;
  p.cabins = p.real ? a.cabins || 0 : 0; p.layout = p.real ? a.layout || null : null;
  if (bans) p.ban = bans.has(String(p.county || '').toUpperCase());
  return p;
};
const banSet = L => L && L.bans && Array.isArray(L.bans.counties) ? new Set(L.bans.counties.map(c => c.toUpperCase())) : null;

// Score one park for someone starting at home = {lon, lat}. Weather is the base; quality, lesser-known and
// open sites nudge it, so weather mostly sets the color. Above 90 it eases off by half so few parks tie at 100.
const scorePark = (p, home, type = 'all') => {
  const h = driveHours(miles(home.lon, home.lat, p.lon, p.lat)), ws = weather(p.w, type);
  const qA = qAdj(p.q), lkA = lkAdj(p.pop, p.q), avA = avAdj(p), raw = ws + qA + lkA + avA;
  const s = Math.max(0, Math.min(100, raw > 90 ? 90 + (raw - 90) / 2 : raw));
  return { ...p, h, ws, qA, lkA, avA, score: Math.round(s), full: !!p.real && p.avst === 'booked' };
};
// Closed for these dates, or day-use only (no individual overnight sites on Recreation.gov): left out everywhere.
const hidden = p => p.avst === 'closed' || p.avst === 'dayuse';
// Tent only: checked by hand (tentOnly in parks.json), or every bookable site on Recreation.gov is tent or walk-in.
const tentOnly = p => !!p.tentOnly || (!!p.layout && Object.keys(p.layout).length > 0 && Object.keys(p.layout).every(k => k === 'tent' || k === 'walkin'));
const walkInOnly = p => !!p.layout && Object.keys(p.layout).length > 0 && Object.keys(p.layout).every(k => k === 'walkin');

// Full campgrounds last, then by score, then by open sites.
const byRank = (a, b) => (a.full - b.full) || (b.score - a.score) || ((b.sites || 0) - (a.sites || 0));

// Rank parks within a drive. parks must already have applyWeekend run on them.
const rank = (parks, { lon, lat, hrs = 99, type = 'all', filter = () => true }) =>
  parks.filter(p => p.live).map(p => scorePark(p, { lon, lat }, type))
    .filter(p => !hidden(p) && p.h <= hrs && filter(p)).sort(byRank);

globalThis.CTWScore = { live, fromLive, weather, chill, qAdj, lkAdj, avAdj, rated, shareable, hidden, tentOnly, walkInOnly, miles, driveHours, applyWeekend, banSet, scorePark, byRank, rank };
})();

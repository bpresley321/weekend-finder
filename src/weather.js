// Turns National Weather Service gridpoint forecasts into weekend summaries.
// Pure functions: no network, so they can be tested with sample data.

const TZ = 'America/Chicago';
const HOUR = 3600e3;
const DAY = 24 * HOUR;

// Unit conversions, picked from the series' unit of measure.
function converter(series) {
  const uom = series?.uom || '';
  if (uom.includes('degC')) return v => v * 9 / 5 + 32;
  if (uom.includes('km_h')) return v => v * 0.621371;
  if (uom.includes('m_s')) return v => v * 2.23694;
  if (uom.endsWith(':mm')) return v => v / 25.4; // millimeters to inches
  return v => v;
}

// ISO 8601 duration like PT1H, PT3H, P1DT6H, in hours.
function durationHours(d) {
  const m = /P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec(d || '');
  if (!m) return 1;
  return (+(m[1] || 0)) * 24 + (+(m[2] || 0)) + (+(m[3] || 0)) / 60;
}

// Expand a gridpoint series ({values:[{validTime:"start/PTnH", value}]}) to hourly values.
// Amounts that cover several hours (precipitation) are split evenly across them.
export function hourly(series, { split = false } = {}) {
  const out = new Map();
  if (!series?.values) return out;
  const conv = converter(series);
  for (const { validTime, value } of series.values) {
    if (value == null) continue;
    const [start, dur] = validTime.split('/');
    const t0 = Date.parse(start);
    const n = Math.max(1, Math.round(durationHours(dur)));
    const v = conv(value) / (split ? n : 1);
    for (let i = 0; i < n; i++) out.set(t0 + i * HOUR, v);
  }
  return out;
}

// Hours offset from UTC in Chicago at a given moment (-6 in winter, -5 in summer).
export function chicagoOffset(date) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'shortOffset' })
    .formatToParts(date).find(p => p.type === 'timeZoneName')?.value || 'GMT-6';
  const m = /GMT([+-]\d+)/.exec(name);
  return m ? +m[1] : -6;
}

function chicagoDate(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short'
  }).formatToParts(date).map(p => [p.type, p.value]));
  return { y: +parts.year, m: +parts.month, d: +parts.day, wd: parts.weekday };
}

// The weekend we're planning for, in Chicago time.
// Sunday through Thursday: the coming Friday–Sunday. Friday and Saturday: the current one.
export function weekendWindow(now = new Date()) {
  const { y, m, d, wd } = chicagoDate(now);
  const dow = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[wd];
  const toFri = dow === 6 ? -1 : 5 - dow; // Sunday (0) looks ahead 5 days
  const fri = Date.UTC(y, m - 1, d + toFri); // Friday's date, as a UTC midnight
  // Local Chicago clock time on Friday + dayOff, as a UTC timestamp.
  const at = (dayOff, hour) => {
    const asIfUtc = fri + dayOff * DAY + hour * HOUR;
    return asIfUtc - chicagoOffset(new Date(asIfUtc + 6 * HOUR)) * HOUR;
  };
  const fmt = t => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
    .format(new Date(t)).replace(',', '');
  // Thursday night (for long weekends), only while it's still ahead of us: Sunday through Thursday.
  const thu = dow >= 5 ? null : {
    label: `${fmt(fri - DAY)} – ${fmt(fri + 2 * DAY)}`,
    start: at(-1, 17),                                // Thursday 5 p.m. (arrival)
    night: { start: at(-1, 19), end: at(0, 7) }       // 7 p.m.–7 a.m.
  };
  return {
    thu,
    label: `${fmt(fri)} – ${fmt(fri + 2 * DAY)}`,
    start: at(0, 12),                 // Friday noon
    end: at(2, 18),                   // Sunday 6 p.m.
    days: [0, 1, 2].map(i => ({ start: at(i, 9), end: at(i, 18) })),       // 9 a.m.–6 p.m.
    nights: [0, 1].map(i => ({ start: at(i, 19), end: at(i + 1, 7) }))     // 7 p.m.–7 a.m.
  };
}

const pick = (map, a, b) => { const r = []; for (const [t, v] of map) if (t >= a && t < b) r.push(v); return r; };
const max = a => a.length ? Math.max(...a) : null;
const min = a => a.length ? Math.min(...a) : null;
const avg = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
const round = (v, d = 0) => v == null ? null : Math.round(v * 10 ** d) / 10 ** d;

// One park's weekend summary from its gridpoint forecast (the JSON at forecastGridData).
export function summarize(grid, win) {
  const p = grid.properties || grid;
  const T = hourly(p.temperature);
  const W = hourly(p.windSpeed);
  const G = hourly(p.windGust);
  const PoP = hourly(p.probabilityOfPrecipitation);
  const Q = hourly(p.quantitativePrecipitation, { split: true });
  const S = hourly(p.skyCover);
  const nightVals = map => win.nights.flatMap(n => pick(map, n.start, n.end));
  const gusts = pick(G, win.start, win.end);
  let thu = null;
  if (win.thu) {                                       // Thursday 5 p.m. to Friday noon
    const n = win.thu.night, tg = pick(G, win.thu.start, win.start);
    thu = {
      lo: round(min(pick(T, n.start, n.end))),
      rain: round(max(pick(PoP, win.thu.start, win.start))) ?? 0,
      gust: round(max(tg.length ? tg : pick(W, win.thu.start, win.start))),
      wind: round(avg(pick(W, n.start, n.end))),
      cloud: round(avg(pick(S, n.start, n.end)))
    };
    if (thu.lo == null) thu = null;                    // forecast doesn't reach back that far
  }
  return {
    thu,                                                              // Thursday night, for long weekends (or null)
    hi: win.days.map(x => round(max(pick(T, x.start, x.end)))),      // daytime highs Fri, Sat, Sun (°F)
    lo: win.nights.map(x => round(min(pick(T, x.start, x.end)))),    // overnight lows Fri, Sat nights (°F)
    rain: round(max(pick(PoP, win.start, win.end))) ?? 0,             // highest rain chance, Fri noon–Sun 6 p.m. (%)
    ovr: round(max(nightVals(PoP))) ?? 0,                             // highest overnight rain chance (%)
    precip: round(pick(Q, win.start, win.end).reduce((s, v) => s + v, 0), 2), // total rain (inches)
    gust: round(max(gusts.length ? gusts : pick(W, win.start, win.end))),     // strongest gust (mph)
    wind: round(avg(nightVals(W))),                                   // average overnight wind (mph), for wind chill
    cloud: round(avg(nightVals(S)))                                   // average overnight cloud cover (%)
  };
}

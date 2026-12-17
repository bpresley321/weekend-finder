// Weekend campsite availability for federal campgrounds, from Recreation.gov's
// month availability data (the same data its campground pages show).
// Read lightly: one request per campground per month, about twice a day, never booking.

export const RECGOV_CREDIT = 'https://www.recreation.gov/';

// "2026-12-18" for the Friday and Saturday nights of the weekend window (Chicago dates).
export function weekendNights(win) {
  const fmt = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
  return win.nights.map(n => fmt(n.start));
}

// The same, starting Thursday night (long weekend), or null once Thursday has passed.
export function longNights(win) {
  if (!win.thu) return null;
  const fmt = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
  return [fmt(win.thu.night.start), ...weekendNights(win)];
}

export function monthUrls(facilityId, nights) {
  const months = [...new Set(nights.map(d => d.slice(0, 7)))];
  return months.map(m =>
    `https://www.recreation.gov/api/camps/availability/campground/${encodeURIComponent(facilityId)}/month?start_date=${m}-01T00%3A00%3A00.000Z`);
}

// Recreation.gov's facility id from our park record ("ridb-232718" or a booking link).
export function facilityId(park) {
  const m = /^ridb-(\d+)$/.exec(park.id) || /\/campgrounds\/(\d+)/.exec(park.book || '');
  return m ? m[1] : null;
}

// Count sites for the weekend from one or more month responses. Only individual overnight sites count:
// not group, day-use, picnic, parking, mooring or management sites, and not equestrian or boat-in sites
// (they need a horse or a boat). Cabins and overnight shelters are counted separately (cabins), not in `both`.
//   "Available" = reservable and open; "Open" = first-come, first-served and open;
//   "Reserved" = booked; anything else ("Not Available", "Not Reservable", "Not Yet Released"...) = closed or not bookable.
const INDIVIDUAL = s => !/group|management|picnic|parking|mooring|day use|equestrian|horse|boat[ -]?in/i.test(s.type) &&
  !(/shelter/i.test(s.type) && !/overnight shelter/i.test(s.type)) && !/day/i.test(s.use || '');

// What kind of site it is, from Recreation.gov's campsite type ("STANDARD ELECTRIC", "TENT ONLY NONELECTRIC", "WALK TO"...).
export function siteKind(type = '') {
  const t = type.toLowerCase();
  if (/walk/.test(t)) return 'walkin';
  if (/shelter|cabin|yurt/.test(t)) return 'shelter';
  if (/tent/.test(t)) return 'tent';
  if (/electric/.test(t) && !/nonelectric|non-electric/.test(t)) return 'electric';
  return 'standard';
}

export function summarizeAvailability(months, nights) {
  const sites = {};
  for (const mo of months) for (const [id, s] of Object.entries(mo?.campsites || {})) {
    sites[id] = sites[id] || { av: {}, type: s.campsite_type || '', use: s.type_of_use || '' };
    Object.assign(sites[id].av, s.availabilities || {});
  }
  let both = 0, any = 0, fcfs = 0, reserved = 0, closed = 0, total = 0, cabins = 0;
  const kinds = {}, layout = {};   // layout: every individual site by kind, open or not (to spot tent-only or walk-in-only campgrounds)
  for (const s of Object.values(sites)) {
    if (!INDIVIDUAL(s)) continue;
    total++;
    const k = siteKind(s.type); layout[k] = (layout[k] || 0) + 1;
    const st = nights.map(d => s.av[`${d}T00:00:00Z`]);
    if (st.every(v => v === 'Available')) { if (k === 'shelter') cabins++; else { both++; kinds[k] = (kinds[k] || 0) + 1; } }
    if (st.some(v => v === 'Available')) any++;
    if (st.some(v => v === 'Open')) fcfs++;
    if (st.some(v => v === 'Available' || v === 'Open')) continue;
    if (st.some(v => v === 'Reserved')) reserved++; else closed++;
  }
  // What to tell people when nothing is open: booked if most sites are reserved, closed if most aren't bookable.
  // dayuse: the calendar lists sites, but none for an individual overnight stay (e.g. a day-use or group-only park).
  const status = both || any ? 'open' : fcfs ? 'firstcome' : !total ? (Object.keys(sites).length ? 'dayuse' : 'unknown')
    : reserved >= closed ? 'booked' : closed > 0 ? 'closed' : 'unknown';
  return { both, any, fcfs, reserved, closed, total, status, kinds, cabins, layout };
}

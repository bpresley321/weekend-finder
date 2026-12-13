// Weekend campsite availability for federal campgrounds, from Recreation.gov's
// month availability data (the same data its campground pages show).
// Read lightly: one request per campground per month, about twice a day, never booking.

export const RECGOV_CREDIT = 'https://www.recreation.gov/';

// "2026-12-18" for the Friday and Saturday nights of the weekend window (Chicago dates).
export function weekendNights(win) {
  const fmt = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
  return win.nights.map(n => fmt(n.start));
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

// Count sites open for the weekend from one or more month responses.
// "Available" = reservable and open; "Open" = first-come, first-served and open.
export function summarizeAvailability(months, nights) {
  const sites = {};
  for (const mo of months) for (const [id, s] of Object.entries(mo?.campsites || {})) {
    sites[id] = sites[id] || { av: {}, type: s.campsite_type || '' };
    Object.assign(sites[id].av, s.availabilities || {});
  }
  const status = (s, d) => s.av[`${d}T00:00:00Z`];
  let both = 0, any = 0, fcfs = 0, total = 0;
  for (const s of Object.values(sites)) {
    if (/management|group/i.test(s.type)) continue;   // skip admin and group-only sites
    total++;
    const st = nights.map(d => status(s, d));
    if (st.every(v => v === 'Available')) both++;
    if (st.some(v => v === 'Available')) any++;
    if (st.some(v => v === 'Open')) fcfs++;
  }
  return { both, any, fcfs, total };
}

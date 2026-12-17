// Quality ratings (1 to 3), set by hand in the review table (/admin/parks.html).
// public/ratings.json holds ratings in bulk (drafts, or approved ones marked by: 'ben'); ratings saved from the review table live in KV
// (key `ratings`) and win over the drafts. The score itself is in public/score.js.

export const RATING_LABELS = { 1: 'Skip', 2: 'Solid', 3: 'Standout' };

// Put each park's rating on it: q (1-3 or undefined), qNote, qBy ('ben' or 'draft'), qAt.
export function mergeRatings(list, drafts = {}, saved = {}) {
  return list.map(p => {
    const s = saved[p.id], d = drafts[p.id];
    if (s && s.q === null) return { ...p, q: undefined, qNote: s.note || '', qBy: 'ben', qAt: s.at };   // cleared by hand
    if (s && valid(s.q)) return { ...p, q: s.q, qNote: s.note || '', qBy: 'ben', qAt: s.at };
    if (d && valid(d.q)) return { ...p, q: d.q, qNote: d.note || '', qBy: d.by === 'ben' ? 'ben' : 'draft' };   // by: 'ben' = approved by Ben
    return { ...p, q: undefined, qNote: '', qBy: '' };
  });
}

const valid = q => q === 1 || q === 2 || q === 3;

// Check a save from the review table: {id, q: 1|2|3|null, note}. Returns the record to store, or an error.
export function ratingFromBody(body, knownIds) {
  const id = String(body?.id || '');
  if (!knownIds.has(id)) return { error: 'Unknown park' };
  const q = body.q === null || body.q === '' ? null : Number(body.q);
  if (q !== null && !valid(q)) return { error: 'Rating must be 1, 2 or 3' };
  const note = String(body.note || '').trim().slice(0, 300);
  return { id, record: { q, note, at: new Date().toISOString() } };
}

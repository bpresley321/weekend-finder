import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../public/score.js';
import { mergeRatings, ratingFromBody } from '../src/ratings.js';
import { readFileSync } from 'node:fs';

const S = globalThis.CTWScore;
const wx = { hi: [70, 72, 71], lo: [50, 52], rain: 0, ovr: 0, gust: 10, wind: 4, cloud: 10 };
const park = (o = {}) => ({ id: 'x', name: 'X', lon: -97.74, lat: 30.27, pop: 3, w: wx, live: true, ...o });
const home = { lon: -97.74, lat: 30.27 };

test('quality adjusts the score: standout +4, solid 0, skip −10, unrated 0', () => {
  assert.deepEqual([3, 2, 1, undefined].map(S.qAdj), [4, 0, -10, 0]);
});

test('lesser-known boost only for parks rated 2 or 3; famous penalty always', () => {
  assert.equal(S.lkAdj(1, undefined), 0);
  assert.equal(S.lkAdj(1, 1), 0);
  assert.equal(S.lkAdj(1, 2), 8);
  assert.equal(S.lkAdj(2, 3), 4);
  assert.equal(S.lkAdj(5, undefined), -8);
  assert.equal(S.lkAdj(5, 3), -8);
});

test('an unrated quiet campground with open sites no longer beats a rated park on equal weather', () => {
  const coe = S.scorePark(park({ id: 'coe', pop: 2, real: true, avst: 'open', sites: 30 }), home);
  const st = S.scorePark(park({ id: 'st', pop: 2, q: 3 }), home);
  assert.equal(coe.lkA, 0);
  assert.equal(coe.avA, 0);   // no +4 for plenty of sites until state parks have availability
  assert.ok(st.score > coe.score);
});

test('rank: shareable filter keeps only parks rated 2 or 3; full last; closed dropped', () => {
  const parks = [park({ id: 'a', q: 2 }), park({ id: 'b' }), park({ id: 'c', q: 1 }), park({ id: 'd', q: 3, real: true, avst: 'booked' }), park({ id: 'e', q: 3, real: true, avst: 'closed' })];
  assert.deepEqual(S.rank(parks, { ...home, filter: S.shareable }).map(p => p.id), ['a', 'd']);
  assert.deepEqual(S.rank(parks, { ...home }).map(p => p.id), ['a', 'b', 'c', 'd']);
});

test('applyWeekend reads forecast, open sites and burn bans', () => {
  const L = { parks: { x: { hi: [70, null, 72], lo: [50, 51], rain: 10 } }, avail: { x: { both: 7, any: 0, fcfs: 0, status: 'open' } }, bans: { counties: ['TRAVIS'] } };
  const p = S.applyWeekend({ id: 'x', county: 'Travis' }, L, { bans: S.banSet(L) });
  assert.equal(p.live, true);
  assert.deepEqual(p.w.hi, [70, 72, 72]);
  assert.equal(p.sites, 7);
  assert.equal(p.ban, true);
});

test('ratings: saved beat drafts, cleared by hand stays unrated, drafts file is valid', () => {
  const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const out = mergeRatings(list, { a: { q: 2 }, b: { q: 3 }, c: { q: 2 }, d: { q: 3, by: 'ben' } }, { b: { q: 1, note: 'run down' }, c: { q: null } });
  assert.deepEqual(out.map(p => [p.q, p.qBy]), [[2, 'draft'], [1, 'ben'], [undefined, 'ben'], [3, 'ben']]);
  const drafts = JSON.parse(readFileSync(new URL('../public/ratings.json', import.meta.url)));
  for (const [id, r] of Object.entries(drafts)) assert.ok([1, 2, 3].includes(r.q), id);
});

test('ratingFromBody validates', () => {
  const ids = new Set(['a']);
  assert.equal(ratingFromBody({ id: 'zz', q: 2 }, ids).error, 'Unknown park');
  assert.equal(ratingFromBody({ id: 'a', q: 4 }, ids).error, 'Rating must be 1, 2 or 3');
  assert.equal(ratingFromBody({ id: 'a', q: '3', note: ' ok ' }, ids).record.q, 3);
  assert.equal(ratingFromBody({ id: 'a', q: null }, ids).record.q, null);
});

test('hidden: closed and day-use; tent only from hand check or site layout', () => {
  assert.equal(S.hidden({ avst: 'dayuse' }), true);
  assert.equal(S.hidden({ avst: 'closed' }), true);
  assert.equal(S.hidden({ avst: 'open' }), false);
  assert.equal(S.tentOnly({ tentOnly: true }), true);
  assert.equal(S.tentOnly({ layout: { tent: 4, walkin: 2 } }), true);
  assert.equal(S.tentOnly({ layout: { tent: 4, electric: 1 } }), false);
  assert.equal(S.walkInOnly({ layout: { walkin: 3 } }), true);
  const parks = [{ id: 'a', lon: -97.74, lat: 30.27, w: { hi: [70, 70, 70], lo: [50, 50], rain: 0, ovr: 0, gust: 10, cloud: 10 }, live: true, avst: 'dayuse' }];
  assert.equal(S.rank(parks, { lon: -97.74, lat: 30.27 }).length, 0);
});

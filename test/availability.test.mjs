import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekendNights, longNights, monthUrls, facilityId, summarizeAvailability, siteKind } from '../src/availability.js';
import { weekendWindow } from '../src/weather.js';

test('weekend nights and month requests', () => {
  const nights = weekendNights(weekendWindow(new Date('2026-12-16T18:00:00Z')));
  assert.deepEqual(nights, ['2026-12-18', '2026-12-19']);
  assert.equal(monthUrls('232718', nights).length, 1);
  assert.equal(monthUrls('1', ['2027-04-30', '2027-05-01']).length, 2);   // weekend spanning two months
  assert.match(monthUrls('232718', nights)[0], /campground\/232718\/month\?start_date=2026-12-01T00%3A00%3A00\.000Z$/);
});

test('facility ids from park records', () => {
  assert.equal(facilityId({ id: 'ridb-232718' }), '232718');
  assert.equal(facilityId({ id: 'tp', book: 'https://www.recreation.gov/camping/campgrounds/232718' }), '232718');
  assert.equal(facilityId({ id: 'colorado-bend' }), null);
});

test('counts sites open both nights, either night, and first-come', () => {
  const site = (type, fri, sat) => ({ campsite_type: type, availabilities: { '2026-12-18T00:00:00Z': fri, '2026-12-19T00:00:00Z': sat } });
  const mo = { campsites: {
    a: site('STANDARD ELECTRIC', 'Available', 'Available'),
    b: site('STANDARD ELECTRIC', 'Available', 'Reserved'),
    c: site('TENT ONLY NONELECTRIC', 'Reserved', 'Reserved'),
    d: site('WALK TO', 'Open', 'Open'),
    e: site('GROUP STANDARD AREA', 'Available', 'Available'),
    f: site('MANAGEMENT', 'Available', 'Available')
  } };
  assert.deepEqual(summarizeAvailability([mo], ['2026-12-18', '2026-12-19']), { both: 1, any: 2, fcfs: 1, reserved: 1, closed: 0, total: 4, status: 'open', kinds: { electric: 1 }, cabins: 0, layout: { electric: 2, tent: 1, walkin: 1 } });
});

test('tells closed-for-the-season from booked', () => {
  const nights = ['2026-12-18', '2026-12-19'];
  const many = (n, fri, sat) => Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i), { campsite_type: 'STANDARD ELECTRIC', availabilities: { '2026-12-18T00:00:00Z': fri, '2026-12-19T00:00:00Z': sat } }]));
  assert.equal(summarizeAvailability([{ campsites: many(30, 'Not Available', 'Not Available') }], nights).status, 'closed');
  assert.equal(summarizeAvailability([{ campsites: many(30, 'Reserved', 'Reserved') }], nights).status, 'booked');
  assert.equal(summarizeAvailability([{ campsites: { ...many(3, 'Reserved', 'Reserved') } }], nights).status, 'booked');
  assert.equal(summarizeAvailability([{ campsites: { g: { campsite_type: 'GROUP STANDARD ELECTRIC', availabilities: {} } } }], nights).status, 'dayuse');
  assert.equal(summarizeAvailability([{ campsites: {} }], nights).status, 'unknown');
  assert.equal(summarizeAvailability([{ campsites: { d: { campsite_type: 'PICNIC', type_of_use: 'Day', availabilities: {} } } }], nights).total, 0);
});

test('sorts open sites by kind', () => {
  assert.equal(siteKind('STANDARD ELECTRIC'), 'electric');
  assert.equal(siteKind('RV NONELECTRIC'), 'standard');
  assert.equal(siteKind('TENT ONLY ELECTRIC'), 'tent');
  assert.equal(siteKind('WALK TO'), 'walkin');
  assert.equal(siteKind('OVERNIGHT SHELTER ELECTRIC'), 'shelter');
  const av = { '2026-12-18T00:00:00Z': 'Available', '2026-12-19T00:00:00Z': 'Available' };
  const r = summarizeAvailability([{ campsites: { a: { campsite_type: 'STANDARD ELECTRIC', availabilities: av }, b: { campsite_type: 'RV ELECTRIC', availabilities: av }, c: { campsite_type: 'TENT ONLY NONELECTRIC', availabilities: av } } }], ['2026-12-18', '2026-12-19']);
  assert.deepEqual(r.kinds, { electric: 2, tent: 1 });
});

test('long weekend nights start Thursday', () => {
  const win = weekendWindow(new Date('2026-12-16T18:00:00Z'));
  assert.deepEqual(longNights(win), ['2026-12-17', '2026-12-18', '2026-12-19']);
  assert.equal(longNights(weekendWindow(new Date('2026-12-19T18:00:00Z'))), null);
});

test('leaves out equestrian and boat-in sites; counts cabins on their own', () => {
  const av = { '2026-12-18T00:00:00Z': 'Available', '2026-12-19T00:00:00Z': 'Available' };
  const r = summarizeAvailability([{ campsites: {
    a: { campsite_type: 'STANDARD NONELECTRIC', availabilities: av },
    b: { campsite_type: 'EQUESTRIAN NONELECTRIC', availabilities: av },
    c: { campsite_type: 'BOAT IN', availabilities: av },
    d: { campsite_type: 'CABIN NONELECTRIC', availabilities: av },
    e: { campsite_type: 'OVERNIGHT SHELTER ELECTRIC', availabilities: av }
  } }], ['2026-12-18', '2026-12-19']);
  assert.deepEqual([r.both, r.cabins, r.total], [1, 2, 3]);
  assert.deepEqual(r.kinds, { standard: 1 });
});

test('Mustang-style day-use park: only a day-use group shelter on the calendar', () => {
  const r = summarizeAvailability([{ campsites: { x: { campsite_type: 'GROUP STANDARD ELECTRIC', type_of_use: 'Day', availabilities: { '2026-12-18T00:00:00Z': 'Not Reservable' } } } }], ['2026-12-18', '2026-12-19']);
  assert.equal(r.status, 'dayuse');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildParkList, baseKey, regionFor } from '../src/parks.js';

const curated = JSON.parse(readFileSync(new URL('../public/parks.json', import.meta.url)));
const f = (ParkName, x, y) => ({ attributes: { ParkName }, geometry: { x, y } });

test('baseKey matches state layer names to curated names', () => {
  assert.equal(baseKey('Colorado Bend State Park'), 'colorado bend');
  assert.equal(baseKey('Lake Somerville - Birch Creek Unit'), 'lake somerville');
  assert.equal(baseKey('Martin Dies, Jr.'), 'martin dies jr');
  assert.equal(baseKey('Martin Dies Jr. State Park'), 'martin dies jr');
  assert.equal(baseKey('World Birding Center - Estero Llano Grande'), 'estero llano grande');
  assert.equal(baseKey('Enchanted Rock State Natural Area'), 'enchanted rock');
});

test('regions land where expected', () => {
  assert.equal(regionFor(-103.9, 29.4), 'bb');   // Big Bend Ranch
  assert.equal(regionFor(-101.2, 34.9), 'pp');   // Palo Duro Canyon
  assert.equal(regionFor(-94.0, 32.7), 'pw');    // Caddo Lake
  assert.equal(regionFor(-94.95, 29.2), 'gc');   // Galveston Island
  assert.equal(regionFor(-98.13, 26.18), 'st');  // Bentsen-Rio Grande Valley
  assert.equal(regionFor(-98.45, 31.02), 'hc');  // Colorado Bend
  assert.equal(regionFor(-97.29, 30.11), 'pl');  // Bastrop
});

test('buildParkList merges the state layer with curated details', () => {
  const list = buildParkList([
    f('Colorado Bend', -98.44, 31.02), f('Colorado Bend', -98.46, 31.03),
    f('Lake Somerville - Birch Creek Unit', -96.65, 30.32),
    f('Lake Somerville - Nails Creek Unit', -96.7, 30.28),
    f('Ray Roberts Lake - Johnson Branch Un', -97.1, 33.4),
    f('Martin Dies, Jr.', -94.17, 30.85),
    f('Enchanted Rock', -98.82, 30.5),
    f('Palo Duro Canyon', -101.66, 34.98),
    f('Caprock Canyons Trailway', -101.0, 34.4),
    { attributes: { ParkName: 'Broken' }, geometry: null }
  ], curated);
  const by = Object.fromEntries(list.map(p => [p.id, p]));
  assert.equal(by['colorado-bend'].name, 'Colorado Bend State Park');
  assert.equal(by['colorado-bend'].lon, -98.45);
  assert.equal(by['colorado-bend'].hi, 'Gorman Falls hike');           // curated highlight kept
  assert.equal(by['lake-somerville-birch-creek-unit'].name, 'Lake Somerville State Park – Birch Creek Unit');
  assert.equal(by['ray-roberts-lake-johnson-branch-unit'].name, 'Ray Roberts Lake State Park – Johnson Branch Unit');
  assert.equal(by['martin-dies-jr'].name, 'Martin Dies Jr. State Park');
  assert.equal(by['enchanted-rock'].name, 'Enchanted Rock State Natural Area');
  assert.equal(by['enchanted-rock'].dark, true);
  assert.equal(by['palo-duro-canyon'].pop, 5);
  assert.equal(by['colorado-bend'].curated, true);
  assert.equal(by['palo-duro-canyon'].curated, false);
  assert.equal(by['palo-duro-canyon'].r, 'pp');
  assert.equal(by['caprock-canyons-trailway'].name, 'Caprock Canyons State Park Trailway');
  assert.ok(list.some(p => p.corps && p.name.startsWith('Cedar Breaks')));  // Army COE parks kept
  assert.ok(!list.some(p => p.name.startsWith('Broken')));
});

import { agencyOf, titleCase, ridbParks, mergeFederal } from '../src/parks.js';

test('federal campgrounds: agency, names, curated match, merge', () => {
  assert.equal(agencyOf({ ORGANIZATION: [{ OrgAbbrevName: 'USACE', OrgName: 'US Army Corps of Engineers' }] }), 'coe');
  assert.equal(agencyOf({ ORGANIZATION: [{ OrgName: 'USDA Forest Service' }] }), 'usfs');
  assert.equal(agencyOf({ ORGANIZATION: [{ OrgAbbrevName: 'NPS' }] }), 'nps');
  assert.equal(titleCase('POTTERS CREEK PARK (CANYON LAKE)'), 'Potters Creek Park (Canyon Lake)');
  assert.equal(titleCase('LAKE OF THE PINES - BRUSHY CREEK'), 'Lake of the Pines - Brushy Creek');
  const fac = [
    { FacilityID: '1', FacilityName: 'CEDAR BREAKS PARK', FacilityTypeDescription: 'Campground', FacilityLatitude: 30.671, FacilityLongitude: -97.732, ORGANIZATION: [{ OrgAbbrevName: 'USACE' }] },
    { FacilityID: '2', FacilityName: 'DOUBLE LAKE', FacilityTypeDescription: 'Campground', FacilityLatitude: 30.56, FacilityLongitude: -95.13, ORGANIZATION: [{ OrgName: 'USDA Forest Service' }] },
    { FacilityID: '3', FacilityName: 'VISITOR CENTER', FacilityTypeDescription: 'Facility', FacilityLatitude: 30, FacilityLongitude: -97 },
    { FacilityID: '4', FacilityName: 'NOWHERE', FacilityTypeDescription: 'Campground', FacilityLatitude: 0, FacilityLongitude: 0 }
  ];
  const fed = ridbParks(fac, curated);
  assert.equal(fed.length, 2);
  const cb = fed.find(p => p.id === 'ce');                 // matched the curated Cedar Breaks
  assert.equal(cb.hi, 'Goodwater Loop trail');
  assert.equal(cb.book, 'https://www.recreation.gov/camping/campgrounds/1');
  const dl = fed.find(p => p.id === 'ridb-2');
  assert.equal(dl.type, 'usfs');
  assert.equal(dl.name, 'Double Lake');
  const state = buildParkList([f('Colorado Bend', -98.45, 31.02)], curated);
  const merged = mergeFederal(state, fed, curated);
  assert.equal(merged.filter(p => p.id === 'ce').length, 1);  // no duplicate Cedar Breaks
  assert.ok(merged.some(p => p.id === 'pc'));                  // curated COE parks RIDB didn't cover stay
});

test('federal cleanup: no shelters or day-use, tidy names, no duplicate ids, COE handover', () => {
  const coe = (id, name, lat, lon) => ({ FacilityID: id, FacilityName: name, FacilityTypeDescription: 'Campground', FacilityLatitude: lat, FacilityLongitude: lon, ORGANIZATION: [{ OrgAbbrevName: 'USACE' }] });
  const fac = [
    coe('10', 'LAKELAND PAVILION', 33.10, -96.44),
    coe('11', 'BRUSHY CREEK DAY USE', 31.0, -97.5),
    coe('12', 'HICKORY CREEK (TX)', 33.1, -97.0),
    coe('12', 'HICKORY CREEK (TX)', 33.1, -97.0),
    coe('13', 'TAYLOR', 30.6642, -97.3644),
    { FacilityID: '14', FacilityName: 'COTTONWOOD (BIG BEND, TX)', FacilityTypeDescription: 'Campground', FacilityLatitude: 29.14, FacilityLongitude: -103.52, ORGANIZATION: [{ OrgAbbrevName: 'NPS' }] }
  ];
  for (let i = 0; i < 20; i++) fac.push(coe(String(100 + i), 'SOME PARK ' + i, 31 + i * 0.01, -97));
  const fed = ridbParks(fac, curated);
  const names = fed.map(p => p.name);
  assert.ok(!names.some(n => /Pavilion|Day Use/.test(n)));
  assert.equal(names.filter(n => n === 'Hickory Creek').length, 1);
  assert.ok(names.includes('Cottonwood (Big Bend)'));
  const taylor = fed.find(p => p.name.startsWith('Taylor'));
  assert.equal(taylor.id, 'tp');                         // matched the hand-entered Taylor Park
  assert.equal(taylor.hi, 'Fishing and birding');
  const merged = mergeFederal(buildParkList([f('Colorado Bend', -98.45, 31.02)], curated), fed, curated);
  assert.equal(merged.filter(p => p.id === 'tp').length, 1);
  assert.ok(!merged.some(p => p.id === 'pc'));          // unmatched hand-entered COE parks are dropped
});

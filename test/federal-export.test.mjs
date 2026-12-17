import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, agencyFor, buildFederal, dedupe } from '../scripts/build-federal.mjs';
import { countyIndex } from '../src/bans.js';

test('CSV parser handles quotes, commas and line breaks', () => {
  const rows = parseCsv('﻿FacilityID,FacilityName,FacilityDescription\r\n1,"AIRPORT PARK","Lake, ""Waco""\nline two"\n2,HOLIDAY,plain\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].FacilityDescription, 'Lake, "Waco"\nline two');
  assert.equal(rows[1].FacilityName, 'HOLIDAY');
});

test('builds the Texas campground list with agencies and counties', () => {
  const orgs = [
    { OrgID: '130', OrgName: 'US Army Corps of Engineers', OrgAbbrevName: 'USACE', OrgParentID: '' },
    { OrgID: '1301', OrgName: 'Fort Worth District', OrgAbbrevName: '', OrgParentID: '130' },
    { OrgID: '131', OrgName: 'USDA Forest Service', OrgAbbrevName: 'USFS', OrgParentID: '' }
  ];
  assert.equal(agencyFor('1301', new Map(orgs.map(o => [o.OrgID, o]))), 'coe');
  const idx = countyIndex([{ attributes: { NAME: 'McLennan', STATE_NAME: 'Texas' }, geometry: { rings: [[[-97.6, 31.2], [-96.8, 31.2], [-96.8, 31.9], [-97.6, 31.9], [-97.6, 31.2]]] } }]);
  const fac = [
    { FacilityID: '232511', FacilityName: 'AIRPORT PARK', FacilityTypeDescription: 'Campground', FacilityLatitude: '31.6102', FacilityLongitude: '-97.2366', ParentOrgID: '1301', Reservable: 'true', Enabled: 'true' },
    { FacilityID: '9', FacilityName: 'BOAT RAMP', FacilityTypeDescription: 'Facility', FacilityLatitude: '31.6', FacilityLongitude: '-97.2', ParentOrgID: '1301' },
    { FacilityID: '8', FacilityName: 'NEW MEXICO CAMP', FacilityTypeDescription: 'Campground', FacilityLatitude: '34.8', FacilityLongitude: '-106.3', ParentOrgID: '131' }
  ];
  const list = buildFederal(fac, orgs, idx);
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].FacilityID, list[0].agency, list[0].county, list[0].Reservable], ['232511', 'coe', 'MCLENNAN', true]);
});

test('skips day-use and group-only campgrounds using the campsite list', () => {
  const orgs = [{ OrgID: '130', OrgName: 'US Army Corps of Engineers', OrgAbbrevName: 'USACE', OrgParentID: '' }];
  const idx = countyIndex([{ attributes: { NAME: 'Bell', STATE_NAME: 'Texas' }, geometry: { rings: [[[-98, 30.5], [-97, 30.5], [-97, 31.5], [-98, 31.5], [-98, 30.5]]] } }]);
  const fac = id => ({ FacilityID: id, FacilityName: 'PARK ' + id, FacilityTypeDescription: 'Campground', FacilityLatitude: '31', FacilityLongitude: '-97.5', Reservable: 'true' });
  const ents = ['1', '2', '3', '4'].map(id => ({ EntityID: id, OrgID: '130' }));
  const sites = [
    { FacilityID: '1', CampsiteType: 'GROUP SHELTER ELECTRIC', TypeOfUse: 'Day' },
    { FacilityID: '2', CampsiteType: 'GROUP STANDARD ELECTRIC', TypeOfUse: 'Overnight' },
    { FacilityID: '3', CampsiteType: 'PICNIC', TypeOfUse: 'Day' },
    { FacilityID: '4', CampsiteType: 'STANDARD ELECTRIC', TypeOfUse: 'Overnight' },
    { FacilityID: '4', CampsiteType: 'MANAGEMENT', TypeOfUse: 'Overnight' },
    { FacilityID: '4', CampsiteType: 'OVERNIGHT SHELTER ELECTRIC', TypeOfUse: 'Overnight' }
  ];
  const list = buildFederal(['1', '2', '3', '4'].map(fac), orgs, idx, ents, sites);
  assert.deepEqual(list.map(x => [x.FacilityID, x.sites]), [['4', 2]]);
});

test('keeps Rio Grande campgrounds just outside the outline, drops ones across the Red River', () => {
  const orgs = [{ OrgID: '140', OrgName: 'National Park Service', OrgAbbrevName: 'NPS', OrgParentID: '' }, { OrgID: '130', OrgName: 'US Army Corps of Engineers', OrgAbbrevName: 'USACE', OrgParentID: '' }];
  const idx = countyIndex([
    { attributes: { NAME: 'Brewster', STATE_NAME: 'Texas' }, geometry: { rings: [[[-103.6, 29.2], [-102.9, 29.2], [-102.9, 30.0], [-103.6, 30.0], [-103.6, 29.2]]] } },
    { attributes: { NAME: 'Grayson', STATE_NAME: 'Texas' }, geometry: { rings: [[[-96.95, 33.4], [-96.4, 33.4], [-96.4, 33.82], [-96.95, 33.82], [-96.95, 33.4]]] } }
  ]);
  const fac = (id, lat, lon, org) => ({ FacilityID: id, FacilityName: 'CAMP ' + id, FacilityTypeDescription: 'Campground', FacilityLatitude: String(lat), FacilityLongitude: String(lon), ParentOrgID: org, Reservable: 'true' });
  const list = buildFederal([fac('1', 29.137, -103.522, '140'), fac('2', 33.851, -96.575, '130')], orgs, idx);
  assert.deepEqual(list.map(x => [x.FacilityID, x.county]), [['1', 'BREWSTER']]);
});

test('drops duplicate first-come records next to the bookable campground or with the same name', () => {
  const f = (id, name, lat, lon, Reservable, sites = null) => ({ FacilityID: id, FacilityName: name, FacilityLatitude: lat, FacilityLongitude: lon, Reservable, sites });
  const out = dedupe([
    f('232917', 'BEAR CREEK', 32.59972, -97.5, true, 46), f('248408', 'Mustang - Bear Creek Campground', 32.60419, -97.49472, false),
    f('10085536', 'Sanford Yake Campground', 35.6, -101.6, false), f('10159747', 'Sanford Yake', 35.6, -101.6, false),
    f('253635', 'East Bluff #1 Campground - Lake McClellan', 35.2, -100.87, false), f('253578', 'McDowell Campground', 35.2028, -100.8705, false),
    f('232628', 'LOFERS BEND EAST', 31.9, -97.4, true, 60), f('233716', 'LOFERS BEND WEST', 31.9, -97.4, true, 70)
  ]);
  assert.deepEqual(out.map(x => x.FacilityID).sort(), ['10085536', '232628', '232917', '233716', '253578', '253635']);
});

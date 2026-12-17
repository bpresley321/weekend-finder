import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, agencyFor, buildFederal } from '../scripts/build-federal.mjs';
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

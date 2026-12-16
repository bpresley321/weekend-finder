import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekendWindow, summarize, hourly, chicagoOffset } from '../src/weather.js';

test('on a Sunday, look ahead to next weekend', () => {
  const w = weekendWindow(new Date('2026-12-13T21:00:00Z')); // Sun Dec 13, 3 p.m. Chicago
  assert.equal(w.label, 'Fri Dec 18 – Sun Dec 20');
});

test('on a Saturday, plan for the current weekend', () => {
  const w = weekendWindow(new Date('2026-12-19T18:00:00Z')); // Sat Dec 19
  assert.equal(w.label, 'Fri Dec 18 – Sun Dec 20');
});

test('weekend window on a Wednesday is the coming weekend, in Chicago time', () => {
  const w = weekendWindow(new Date('2026-12-16T18:00:00Z')); // Wed Dec 16
  assert.equal(w.label, 'Fri Dec 18 – Sun Dec 20');
  assert.equal(new Date(w.nights[0].start).toISOString(), '2026-12-19T01:00:00.000Z'); // Fri 7 p.m. CST
  assert.equal(new Date(w.nights[1].end).toISOString(), '2026-12-20T13:00:00.000Z');   // Sun 7 a.m. CST
});

test('daylight saving time shifts the offset', () => {
  assert.equal(chicagoOffset(new Date('2026-07-01T12:00:00Z')), -5);
  assert.equal(chicagoOffset(new Date('2026-12-01T12:00:00Z')), -6);
});

test('multi-hour precipitation is split across its hours', () => {
  const m = hourly({ uom: 'wmoUnit:mm', values: [{ validTime: '2026-12-19T00:00:00+00:00/PT6H', value: 25.4 }] }, { split: true });
  assert.equal(m.size, 6);
  assert.ok(Math.abs([...m.values()].reduce((a, b) => a + b, 0) - 1) < 1e-9); // 1 inch total
});

// A tiny made-up gridpoint forecast in NWS format (metric units, like the real API).
function grid() {
  const temps = [], gust = [], wind = [], pop = [], sky = [], qpf = [];
  const start = Date.parse('2026-12-18T12:00:00Z');
  for (let h = 0; h < 80; h++) {
    const t = new Date(start + h * 3600e3).toISOString().replace('.000Z', '+00:00');
    const localHour = (new Date(start + h * 3600e3).getUTCHours() + 18) % 24; // CST
    const night = localHour >= 19 || localHour < 7;
    temps.push({ validTime: t + '/PT1H', value: night ? 2 : 13 });   // 35.6°F nights, 55.4°F days
    gust.push({ validTime: t + '/PT1H', value: 30 });                 // 18.6 mph
    wind.push({ validTime: t + '/PT1H', value: 16 });                 // ~10 mph
    pop.push({ validTime: t + '/PT1H', value: h === 20 ? 40 : 10 });
    sky.push({ validTime: t + '/PT1H', value: 25 });
  }
  qpf.push({ validTime: '2026-12-19T06:00:00+00:00/PT6H', value: 5.08 });  // 0.2 in overnight Friday
  return { properties: {
    temperature: { uom: 'wmoUnit:degC', values: temps },
    windGust: { uom: 'wmoUnit:km_h-1', values: gust },
    windSpeed: { uom: 'wmoUnit:km_h-1', values: wind },
    probabilityOfPrecipitation: { uom: 'wmoUnit:percent', values: pop },
    skyCover: { uom: 'wmoUnit:percent', values: sky },
    quantitativePrecipitation: { uom: 'wmoUnit:mm', values: qpf }
  } };
}

test('summarize builds the weekend numbers the page scores', () => {
  const s = summarize(grid(), weekendWindow(new Date('2026-12-16T18:00:00Z')));
  assert.deepEqual(s.lo, [36, 36]);
  assert.deepEqual(s.hi, [55, 55, 55]);
  assert.equal(s.gust, 19);
  assert.equal(s.wind, 10);
  assert.equal(s.cloud, 25);
  assert.equal(s.precip, 0.2);
  assert.equal(s.rain, 40);  // hour 20 = Sat 8 a.m. UTC = Sat 2 a.m. CST, overnight
  assert.equal(s.ovr, 40);
});

test('Thursday night is offered Sunday to Thursday, not on Friday', () => {
  const wed = weekendWindow(new Date('2026-12-16T18:00:00Z'));
  assert.equal(wed.thu.label, 'Thu Dec 17 – Sun Dec 20');
  assert.equal(new Date(wed.thu.night.start).toISOString(), '2026-12-18T01:00:00.000Z'); // Thu 7 p.m. Chicago
  assert.equal(weekendWindow(new Date('2026-12-18T18:00:00Z')).thu, null);              // Friday
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summariseWindDays, windLabel, WIND_THRESHOLD_KN } from '../lib/windForecast.js';

const day = (date, speedsByHour) => {
  const time = [];
  const wind_speed_10m = [];
  for (let h = 0; h < 24; h++) {
    time.push(`${date}T${String(h).padStart(2, '0')}:00`);
    wind_speed_10m.push(speedsByHour[h] ?? 5);
  }
  return { time, wind_speed_10m };
};
const merge = (...days) => ({ time: days.flatMap((d) => d.time), wind_speed_10m: days.flatMap((d) => d.wind_speed_10m) });

test('three afternoon hours in a row at 14 knots or more make a windy day', () => {
  const [d] = summariseWindDays(day('2026-12-08', { 13: 14, 14: 16.4, 15: 17.2, 16: 12 }));
  assert.equal(d.windy, true);
  assert.equal(d.max_afternoon_kn, 17.2);
  assert.equal(d.windy_hours, 3);
  assert.equal(windLabel(d), '💨 17 kn');
});

test('gusty but not consistent, a windy morning, or just under: not windy', () => {
  const days = summariseWindDays(merge(
    day('2026-12-09', { 12: 15, 13: 10, 14: 15, 15: 10, 16: 15 }), // never 3 in a row
    day('2026-12-10', { 8: 20, 9: 20, 10: 20, 11: 20 }), // morning only
    day('2026-12-11', { 12: 13.9, 13: 13.9, 14: 13.9, 15: 13.9 }), // just under
    day('2026-12-12', { 17: 20, 18: 20, 19: 20 }), // evening: only 17:00 counts
  ));
  assert.deepEqual(days.map((d) => d.windy), [false, false, false, false]);
  assert.equal(windLabel(days[0]), null);
  assert.equal(WIND_THRESHOLD_KN, 14);
});

test('past days drop out of the wind forecast range', async () => {
  const { windFromDay, dubaiToday } = await import('../lib/windForecast.js');
  assert.equal(windFromDay('2026-12-07', '2026-12-13'), '2026-12-13');
  assert.equal(windFromDay('2026-12-14', '2026-12-13'), '2026-12-14');
  assert.equal(windFromDay('2026-12-13', '2026-12-13'), '2026-12-13');
  // 22:30 UTC on the 12th is already the 13th in Dubai.
  assert.equal(dubaiToday(new Date('2026-12-12T22:30:00Z')), '2026-12-13');
});

// lib/windForecast.js
// Is a day "windy" for Dr Jim's appointments (Jim, 7 Dec)? Average wind
// (not gusts) of at least WIND_THRESHOLD_KN, consistently, in the
// afternoon: WIND_MIN_RUN_HOURS hours in a row between WIND_FROM_HOUR and
// WIND_TO_HOUR, UAE time. Pure, so it can be tested; the fetching is in
// lib/windForecastServer.js.

export const WIND_SPOT = { name: 'Jebel Ali', latitude: 24.99, longitude: 55.02 };
export const WIND_THRESHOLD_KN = 14;
export const WIND_FROM_HOUR = 12; // 12:00
export const WIND_TO_HOUR = 18; // up to 18:00 (the 17:00 hour is the last counted)
export const WIND_MIN_RUN_HOURS = 3;

// Open-Meteo's hourly block ({ time: ['2026-12-08T12:00', ...],
// wind_speed_10m: [knots, ...] }, local time) -> one summary per day:
// { day, windy, max_afternoon_kn, windy_hours, hourly: [{ hour, kn }] }.
export function summariseWindDays(hourly) {
  const times = hourly?.time || [];
  const speeds = hourly?.wind_speed_10m || [];
  const byDay = new Map();
  times.forEach((t, i) => {
    const day = String(t).slice(0, 10);
    const hour = Number(String(t).slice(11, 13));
    const kn = Number(speeds[i]);
    if (!day || !Number.isFinite(hour) || !Number.isFinite(kn)) return;
    if (hour < WIND_FROM_HOUR || hour >= WIND_TO_HOUR) return;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push({ hour, kn: Math.round(kn * 10) / 10 });
  });
  return [...byDay.entries()].map(([day, hours]) => {
    hours.sort((a, b) => a.hour - b.hour);
    // The longest stretch of whole hours in a row at or above the threshold.
    let run = 0;
    let longest = 0;
    let lastWindyHour = null;
    for (const h of hours) {
      if (h.kn >= WIND_THRESHOLD_KN) {
        run = lastWindyHour === h.hour - 1 ? run + 1 : 1;
        lastWindyHour = h.hour;
      } else {
        run = 0;
        lastWindyHour = null;
      }
      longest = Math.max(longest, run);
    }
    const windyHours = hours.filter((h) => h.kn >= WIND_THRESHOLD_KN).length;
    const max = hours.length ? Math.max(...hours.map((h) => h.kn)) : null;
    return { day, windy: longest >= WIND_MIN_RUN_HOURS, max_afternoon_kn: max, windy_hours: windyHours, hourly: hours };
  });
}

// "💨 17 kn" for a windy day, or null.
export function windLabel(day) {
  if (!day?.windy) return null;
  return `💨 ${Math.round(Number(day.max_afternoon_kn))} kn`;
}

// Today's date in the UAE (YYYY-MM-DD). The forecast only matters from
// today on: past days must not keep showing a wind warning (Jim, 13 Dec).
export function dubaiToday(now = new Date()) {
  return now.toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' });
}

// The first day worth showing for a requested range: start, or today if
// start is already past. ISO dates compare correctly as strings.
export function windFromDay(start, today = dubaiToday()) {
  return start > today ? start : today;
}

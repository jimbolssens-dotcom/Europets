// lib/windForecastServer.js
// Fetches the 14-day hourly wind forecast for the spot in lib/windForecast.js
// from Open-Meteo (free, no key) and stores one summary per day in
// wind_forecast_days (migration 263). Run each morning by
// /api/wind-forecast/sweep; forecasts change, so each run overwrites.
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { WIND_SPOT, summariseWindDays } from '@/lib/windForecast';

export async function refreshWindForecast() {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${WIND_SPOT.latitude}&longitude=${WIND_SPOT.longitude}` +
    '&hourly=wind_speed_10m&wind_speed_unit=kn&timezone=Asia%2FDubai&forecast_days=14';
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Wind forecast fetch failed (${res.status})`);
  const data = await res.json();
  const days = summariseWindDays(data.hourly);
  if (days.length === 0) throw new Error('Wind forecast came back empty');
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin
    .from('wind_forecast_days')
    .upsert(days.map((d) => ({ ...d, fetched_at: now })), { onConflict: 'day' });
  if (error) throw error;
  return { days: days.length, windy: days.filter((d) => d.windy).map((d) => d.day) };
}

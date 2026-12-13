// app/api/wind-forecast/route.js
// GET ?start=YYYY-MM-DD&end=YYYY-MM-DD -> { vet_id, days: { 'YYYY-MM-DD':
// { windy, max_afternoon_kn, windy_hours } } } for the appointments page
// (migration 263). Staff only (middleware).
import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabaseClient';
import { windFromDay } from '@/lib/windForecast';

export const dynamic = 'force-dynamic';
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const start = searchParams.get('start');
  const end = searchParams.get('end');
  if (!isDate(start) || !isDate(end)) return NextResponse.json({ error: 'start and end dates are required' }, { status: 400 });
  // Past days are left out, so an old forecast stops showing (Jim, 13 Dec).
  const from = windFromDay(start);
  if (from > end) return NextResponse.json({ vet_id: null, days: {} });
  const [{ data: rows, error }, { data: settings }] = await Promise.all([
    supabase.from('wind_forecast_days').select('day, windy, max_afternoon_kn, windy_hours').gte('day', from).lte('day', end),
    supabase.from('clinic_settings').select('wind_watch_vet_id').eq('id', true).maybeSingle(),
  ]);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const days = Object.fromEntries((rows || []).map((r) => [r.day, { windy: r.windy, max_afternoon_kn: r.max_afternoon_kn, windy_hours: r.windy_hours }]));
  return NextResponse.json({ vet_id: settings?.wind_watch_vet_id || null, days });
}

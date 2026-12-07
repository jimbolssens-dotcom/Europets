// app/api/wind-forecast/sweep/route.js
// GET -> refresh the 14-day wind forecast (lib/windForecastServer.js).
// Vercel Cron, twice each morning (vercel.json), with the same CRON_SECRET
// bearer token as the other cron routes; anyone else gets a 401.
import { NextResponse } from 'next/server';
import { refreshWindForecast } from '@/lib/windForecastServer';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const auth = request.headers.get('authorization');
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  try {
    return NextResponse.json(await refreshWindForecast());
  } catch (err) {
    console.error('Wind forecast refresh failed', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

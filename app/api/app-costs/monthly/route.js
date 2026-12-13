// app/api/app-costs/monthly/route.js
// GET -> email last month's app-cost statement to the accountant
// (migration 264). Vercel Cron on the 1st (vercel.json), with the same
// CRON_SECRET bearer token as the other cron routes. Kept outside
// /api/accounting, whose password cookie a cron job can't carry.
import { NextResponse } from 'next/server';
import { emailStatement } from '@/lib/appCostStatementServer';
import { previousMonth } from '@/lib/appCostStatement';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const auth = request.headers.get('authorization');
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  try {
    return NextResponse.json(await emailStatement(previousMonth()));
  } catch (err) {
    console.error('Monthly app-cost statement failed', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

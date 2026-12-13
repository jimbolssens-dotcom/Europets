// app/api/accounting/app-costs/email/route.js
// POST { month } -> email that month's app-cost statement to the
// accountant now (again, if it already went).
import { NextResponse } from 'next/server';
import { emailStatement } from '@/lib/appCostStatementServer';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const { month } = await request.json();
  if (!/^\d{4}-\d{2}$/.test(month || '')) return NextResponse.json({ error: 'month must be YYYY-MM' }, { status: 400 });
  try {
    return NextResponse.json(await emailStatement(month, { force: true }));
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

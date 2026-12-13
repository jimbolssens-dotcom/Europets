// app/api/accounting/app-costs/route.js
// The monthly app-cost statement (migration 264), behind the accounting
// password (middleware.js).
// GET ?month=YYYY-MM -> { statement, items, settings, sent }
// POST { item } adds a cost line; PATCH { id, ...fields } edits one;
// DELETE ?id= removes one; PUT { settings } saves the rates and the
// accountant's email.
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { buildStatementForMonth } from '@/lib/appCostStatementServer';
import { previousMonth } from '@/lib/appCostStatement';

export const dynamic = 'force-dynamic';

const ITEM_FIELDS = ['name', 'vendor', 'amount', 'currency', 'month', 'active', 'notes'];
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => k in obj).map((k) => [k, obj[k]]));
const fail = (error, status = 400) => NextResponse.json({ error }, { status });

function cleanItem(raw) {
  const item = pick(raw || {}, ITEM_FIELDS);
  if ('amount' in item) item.amount = Number(item.amount) || 0;
  if ('month' in item) item.month = item.month ? `${String(item.month).slice(0, 7)}-01` : null;
  if ('currency' in item && !['USD', 'AED'].includes(item.currency)) item.currency = 'USD';
  return item;
}

export async function GET(request) {
  const month = new URL(request.url).searchParams.get('month') || previousMonth();
  if (!/^\d{4}-\d{2}$/.test(month)) return fail('month must be YYYY-MM');
  try {
    const { statement, clinic } = await buildStatementForMonth(month);
    const [{ data: items }, { data: sent }] = await Promise.all([
      supabaseAdmin.from('app_cost_items').select('*').order('month', { nullsFirst: true }).order('created_at'),
      supabaseAdmin.from('cost_statements').select('*').order('month', { ascending: false }).limit(24),
    ]);
    return NextResponse.json({
      statement,
      items: items || [],
      sent: sent || [],
      settings: {
        cost_statement_email: clinic.cost_statement_email || '',
        default_email: clinic.email || '',
        cost_usd_aed: clinic.cost_usd_aed,
        cost_transcription_usd_per_hour: clinic.cost_transcription_usd_per_hour,
        cost_whatsapp_aed: clinic.cost_whatsapp_aed,
      },
    });
  } catch (err) {
    return fail(err.message, 500);
  }
}

export async function POST(request) {
  const item = cleanItem((await request.json()).item);
  if (!item.name) return fail('name is required');
  const { data, error } = await supabaseAdmin.from('app_cost_items').insert(item).select().single();
  return error ? fail(error.message, 500) : NextResponse.json({ item: data });
}

export async function PATCH(request) {
  const body = await request.json();
  if (!body.id) return fail('id is required');
  const { data, error } = await supabaseAdmin.from('app_cost_items').update(cleanItem(body)).eq('id', body.id).select().single();
  return error ? fail(error.message, 500) : NextResponse.json({ item: data });
}

export async function DELETE(request) {
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return fail('id is required');
  const { error } = await supabaseAdmin.from('app_cost_items').delete().eq('id', id);
  return error ? fail(error.message, 500) : NextResponse.json({ ok: true });
}

export async function PUT(request) {
  const s = (await request.json()).settings || {};
  const update = {};
  if ('cost_statement_email' in s) update.cost_statement_email = String(s.cost_statement_email || '').trim() || null;
  if ('cost_usd_aed' in s) update.cost_usd_aed = Number(s.cost_usd_aed) || 3.6725;
  if ('cost_transcription_usd_per_hour' in s) update.cost_transcription_usd_per_hour = Number(s.cost_transcription_usd_per_hour) || 0;
  if (s.cost_whatsapp_aed && typeof s.cost_whatsapp_aed === 'object') {
    update.cost_whatsapp_aed = Object.fromEntries(Object.entries(s.cost_whatsapp_aed).map(([k, v]) => [k, Number(v) || 0]));
  }
  const { error } = await supabaseAdmin.from('clinic_settings').update(update).eq('id', true);
  return error ? fail(error.message, 500) : NextResponse.json({ ok: true });
}

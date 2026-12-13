// lib/appCostStatementServer.js
// Server-side only. Gathers one month's app costs (migration 264) and
// builds, renders and emails the statement. See lib/appCostStatement.js.
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { sendEmail } from '@/lib/email';
import { buildAppCostStatement, monthRange } from '@/lib/appCostStatement';
import { buildAppCostStatementPdf } from '@/lib/appCostStatementPdf';

async function allRows(table, columns, { start, end }, dateColumn = 'created_at', extra = (q) => q) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await extra(
      supabaseAdmin.from(table).select(columns).gte(dateColumn, start).lt(dateColumn, end)
    ).range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

export async function loadCostSettings() {
  const { data, error } = await supabaseAdmin
    .from('clinic_settings')
    .select('legal_name, phone, email, cost_statement_email, cost_usd_aed, cost_transcription_usd_per_hour, cost_whatsapp_aed')
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data || {};
}

export async function buildStatementForMonth(month) {
  const range = monthRange(month);
  const [clinic, aiRows, transcriptions, waRows, itemsRes] = await Promise.all([
    loadCostSettings(),
    allRows('ai_usage', 'feature, cost_usd', range),
    allRows('transcription_usage', 'audio_seconds', range),
    allRows('whatsapp_billable_messages', 'category', range, 'recorded_at', (q) => q.eq('billable', true)),
    supabaseAdmin.from('app_cost_items').select('*').order('created_at'),
  ]);
  if (itemsRes.error) throw new Error(itemsRes.error.message);

  const aiByFeature = new Map();
  for (const r of aiRows) {
    const g = aiByFeature.get(r.feature) || { feature: r.feature, calls: 0, cost_usd: 0 };
    g.calls += 1;
    g.cost_usd += Number(r.cost_usd) || 0;
    aiByFeature.set(r.feature, g);
  }
  const whatsapp = {};
  for (const r of waRows) whatsapp[r.category || 'other'] = (whatsapp[r.category || 'other'] || 0) + 1;

  const statement = buildAppCostStatement({
    month,
    ai: [...aiByFeature.values()],
    transcriptionSeconds: transcriptions.reduce((s, r) => s + (Number(r.audio_seconds) || 0), 0),
    whatsapp,
    items: itemsRes.data || [],
    settings: {
      usdAed: clinic.cost_usd_aed,
      transcriptionUsdPerHour: clinic.cost_transcription_usd_per_hour,
      whatsappAed: clinic.cost_whatsapp_aed,
    },
  });
  return { statement, clinic };
}

export async function statementPdf(month) {
  const { statement, clinic } = await buildStatementForMonth(month);
  const pdf = await buildAppCostStatementPdf({ statement, clinic });
  return { statement, clinic, pdf };
}

// Builds the month's PDF and emails it to the accountant (clinic_settings.
// cost_statement_email, else the clinic's own address). Records it in
// cost_statements so a re-run of the cron the same month sends nothing.
export async function emailStatement(month, { force = false } = {}) {
  if (!force) {
    const { data: sent } = await supabaseAdmin.from('cost_statements').select('emailed_at').eq('month', `${month}-01`).maybeSingle();
    if (sent?.emailed_at) return { month, skipped: 'already emailed', emailed_at: sent.emailed_at };
  }
  const { statement, clinic, pdf } = await statementPdf(month);
  const to = clinic.cost_statement_email || clinic.email;
  if (!to) throw new Error('No email address for the cost statement');
  const groupLines = statement.groups.map((g) => `${g.name}: AED ${g.aed.toFixed(2)}`).join('\n');
  await sendEmail({
    to,
    subject: `Europets app costs, ${statement.label}`,
    text: `Attached: the software and app running costs for ${statement.label}.\n\n${groupLines}\n\nTotal: AED ${statement.totalAed.toFixed(2)}\n\nUSD amounts converted at ${statement.usdAed} AED per USD. Usage costs (AI, transcription, WhatsApp) are counted by the app itself; subscriptions are the plans as entered under Accounting, App Costs.`,
    attachments: [{ filename: `Europets-app-costs-${month}.pdf`, content: Buffer.from(pdf).toString('base64') }],
  });
  const totals = { totalAed: statement.totalAed, groups: statement.groups.map((g) => ({ name: g.name, aed: g.aed })) };
  await supabaseAdmin
    .from('cost_statements')
    .upsert({ month: `${month}-01`, totals, emailed_to: to, emailed_at: new Date().toISOString() });
  return { month, emailed_to: to, totalAed: statement.totalAed };
}

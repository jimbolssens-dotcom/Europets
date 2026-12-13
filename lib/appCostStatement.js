// lib/appCostStatement.js
// Pure logic for the monthly app-cost statement (migration 264): turns one
// month's usage and the fixed plans into statement lines in AED, the
// currency the accountant books in. No database access here, so it can be
// tested; lib/appCostStatementServer.js fetches the figures.

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// 'YYYY-MM' of the month before `now`, in Dubai time.
export function previousMonth(now = new Date()) {
  const [y, m] = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' }).split('-').map(Number);
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  return `${py}-${String(pm).padStart(2, '0')}`;
}

// UTC instants bounding a Dubai calendar month (UTC+4, no DST).
export function monthRange(month) {
  const [y, m] = month.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1, -4));
  const end = new Date(Date.UTC(y, m, 1, -4));
  return { start: start.toISOString(), end: end.toISOString() };
}

export function monthLabel(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

// ai_usage.feature names (lib/aiUsage.js `_feature`) grouped into a few
// headings an accountant can read.
export function featureLabel(feature) {
  const f = String(feature || '');
  if (f.startsWith('whatsapp')) return 'WhatsApp assistant';
  if (f.startsWith('social')) return 'Social media posts';
  if (f === 'expense-receipt' || f.startsWith('scan')) return 'Receipt and document scanning';
  if (!f) return 'Other';
  return 'Medical records and dictation';
}

// ai: [{ feature, calls, cost_usd }]
// transcriptionSeconds: number
// whatsapp: { [category]: billable message count }
// items: app_cost_items rows (recurring and one-offs)
// settings: { usdAed, transcriptionUsdPerHour, whatsappAed: { [category]: AED } }
export function buildAppCostStatement({ month, ai = [], transcriptionSeconds = 0, whatsapp = {}, items = [], settings = {} }) {
  const usdAed = Number(settings.usdAed) || 3.6725;
  const toAed = (amount, currency) => round2(currency === 'AED' ? amount : Number(amount) * usdAed);
  const lines = [];

  for (const item of items) {
    if (item.active === false) continue;
    const itemMonth = item.month ? String(item.month).slice(0, 7) : null;
    if (itemMonth && itemMonth !== month) continue;
    lines.push({
      group: itemMonth ? 'One-off charges' : 'Subscriptions and hosting',
      name: item.name,
      detail: item.vendor || '',
      currency: item.currency,
      amount: round2(item.amount),
      aed: toAed(item.amount, item.currency),
    });
  }

  const aiByLabel = new Map();
  for (const r of ai) {
    const label = featureLabel(r.feature);
    const g = aiByLabel.get(label) || { label, calls: 0, cost_usd: 0 };
    g.calls += Number(r.calls) || 0;
    g.cost_usd += Number(r.cost_usd) || 0;
    aiByLabel.set(label, g);
  }
  const aiSorted = [...aiByLabel.values()].filter((r) => r.cost_usd > 0).sort((a, b) => b.cost_usd - a.cost_usd);
  for (const r of aiSorted) {
    lines.push({
      group: 'Claude AI usage (Anthropic API)',
      name: r.label,
      detail: `${r.calls} requests`,
      currency: 'USD',
      amount: round2(r.cost_usd),
      aed: toAed(r.cost_usd, 'USD'),
    });
  }

  const hours = (Number(transcriptionSeconds) || 0) / 3600;
  if (hours > 0) {
    const usd = hours * (Number(settings.transcriptionUsdPerHour) || 0);
    lines.push({
      group: 'Voice transcription (AssemblyAI)',
      name: 'Speech to text',
      detail: `${hours.toFixed(1)} hours of audio`,
      currency: 'USD',
      amount: round2(usd),
      aed: toAed(usd, 'USD'),
    });
  }

  const rates = settings.whatsappAed || {};
  for (const [category, count] of Object.entries(whatsapp).sort()) {
    const aed = (Number(count) || 0) * (Number(rates[category]) || 0);
    if (!aed) continue; // free (service replies) or no rate set
    lines.push({
      group: 'WhatsApp messages (Meta)',
      name: `${category[0].toUpperCase()}${category.slice(1)} messages`,
      detail: `${count} charged messages`,
      currency: 'AED',
      amount: round2(aed),
      aed: round2(aed),
    });
  }

  const groups = [];
  for (const line of lines) {
    let g = groups.find((x) => x.name === line.group);
    if (!g) groups.push((g = { name: line.group, lines: [], aed: 0 }));
    g.lines.push(line);
    g.aed = round2(g.aed + line.aed);
  }
  const totalAed = round2(groups.reduce((s, g) => s + g.aed, 0));
  return { month, label: monthLabel(month), usdAed, groups, totalAed };
}

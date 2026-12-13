import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAppCostStatement, previousMonth, monthRange, featureLabel } from '../lib/appCostStatement.js';

test('previous month rolls over the year in Dubai time', () => {
  assert.equal(previousMonth(new Date('2027-01-01T01:00:00Z')), '2026-12');
  // 31 Dec 21:00 UTC is already 1 Jan in Dubai.
  assert.equal(previousMonth(new Date('2026-12-31T21:00:00Z')), '2026-12');
  assert.equal(previousMonth(new Date('2026-12-13T10:00:00Z')), '2026-11');
});

test('month range is the Dubai calendar month', () => {
  assert.deepEqual(monthRange('2026-11'), { start: '2026-10-31T20:00:00.000Z', end: '2026-11-30T20:00:00.000Z' });
});

test('feature names group into readable headings', () => {
  assert.equal(featureLabel('whatsapp-second-look'), 'WhatsApp assistant');
  assert.equal(featureLabel('consult-report'), 'Medical records and dictation');
  assert.equal(featureLabel('social-plan'), 'Social media posts');
  assert.equal(featureLabel('expense-receipt'), 'Receipt and document scanning');
});

test('statement adds subscriptions, usage and one-offs in AED', () => {
  const s = buildAppCostStatement({
    month: '2026-11',
    ai: [
      { feature: 'whatsapp-concierge', calls: 10, cost_usd: 6 },
      { feature: 'whatsapp-second-look', calls: 5, cost_usd: 4 },
      { feature: 'consult-report', calls: 2, cost_usd: 1 },
    ],
    transcriptionSeconds: 7200,
    whatsapp: { marketing: 10, utility: 100, service: 50 },
    items: [
      { name: 'Hosting', vendor: 'V', amount: 20, currency: 'USD', month: null, active: true },
      { name: 'Plan', amount: 72, currency: 'AED', month: null, active: true },
      { name: 'Old plan', amount: 99, currency: 'USD', month: null, active: false },
      { name: 'Meta invoice', amount: 50, currency: 'AED', month: '2026-11-01', active: true },
      { name: 'Other month', amount: 50, currency: 'AED', month: '2026-12-01', active: true },
    ],
    settings: { usdAed: 3.5, transcriptionUsdPerHour: 1, whatsappAed: { marketing: 0.2, utility: 0.05, service: 0 } },
  });
  const g = Object.fromEntries(s.groups.map((x) => [x.name, x]));
  assert.equal(g['Subscriptions and hosting'].aed, 70 + 72);
  assert.equal(g['One-off charges'].aed, 50);
  const ai = g['Claude AI usage (Anthropic API)'];
  assert.equal(ai.lines.length, 2);
  assert.equal(ai.lines[0].name, 'WhatsApp assistant');
  assert.equal(ai.lines[0].aed, 35);
  assert.equal(g['Voice transcription (AssemblyAI)'].aed, 7);
  assert.equal(g['WhatsApp messages (Meta)'].aed, 2 + 5);
  assert.equal(g['WhatsApp messages (Meta)'].lines.length, 2);
  assert.equal(s.totalAed, 142 + 50 + 38.5 + 7 + 7);
  assert.equal(s.label, 'November 2026');
});

test('an empty month has no lines', () => {
  const s = buildAppCostStatement({ month: '2026-09' });
  assert.equal(s.groups.length, 0);
  assert.equal(s.totalAed, 0);
});

// lib/donationStatement.js
// The rows and totals of a client's Payments & Donations statement
// (lib/donationStatementPdf.js). Pure, so it can be tested.
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

// donations: [{ id, donation_number, donor_name, amount, received_at, created_at }]
// allocated: { [donationId]: amount applied to bills }
export function donationStatementRows({ client, donations, allocated = {} }) {
  const clientName = norm(client?.full_name);
  const rows = (donations || [])
    .slice()
    .sort((a, b) => String(a.received_at || a.created_at).localeCompare(String(b.received_at || b.created_at)) || String(a.created_at).localeCompare(String(b.created_at)))
    .map((d) => {
      const amount = round2(d.amount);
      const toBills = Math.min(amount, round2(allocated[d.id] || 0));
      const from = String(d.donor_name || '').trim() || 'Anonymous';
      return { date: d.received_at || d.created_at, ref: d.donation_number || '', from, byClient: !!clientName && norm(from) === clientName, amount, toBills, credit: round2(amount - toBills) };
    });
  const sum = (list, key) => round2(list.reduce((s, r) => s + r[key], 0));
  const supporters = rows.filter((r) => !r.byClient);
  return {
    rows,
    totals: {
      received: sum(rows, 'amount'),
      fromSupporters: sum(supporters, 'amount'),
      supporterCount: supporters.length,
      toBills: sum(rows, 'toBills'),
      credit: sum(rows, 'credit'),
    },
  };
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { donationStatementRows } from '../lib/donationStatement.js';

test('supporters and the client, oldest first, with what went to bills and the credit left', () => {
  const { rows, totals } = donationStatementRows({
    client: { full_name: 'Sample  Owner' },
    donations: [
      { id: 'd2', donation_number: '26-11-2', donor_name: 'sample owner', amount: '100', received_at: '2026-11-21' },
      { id: 'd1', donation_number: '26-11-1', donor_name: 'Supporter A', amount: '200', received_at: '2026-11-20' },
      { id: 'd3', donation_number: '26-12-3', donor_name: '', amount: '50', received_at: '2026-12-02' },
    ],
    allocated: { d1: 200, d2: 60 },
  });
  assert.deepEqual(rows.map((r) => [r.ref, r.from, r.byClient, r.toBills, r.credit]), [
    ['26-11-1', 'Supporter A', false, 200, 0],
    ['26-11-2', 'sample owner', true, 60, 40],
    ['26-12-3', 'Anonymous', false, 0, 50],
  ]);
  assert.deepEqual(totals, { received: 350, fromSupporters: 250, supporterCount: 2, toBills: 260, credit: 90 });
});

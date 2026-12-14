// Concierge review 14 Dec: a client answered "Yes she is" and "Yes" six
// seconds apart (thread 8c4fae64, 12 Dec 17:32). The first run booked the
// new kitten at 12:15 and stayed silent; the second found the slot
// occupied by that booking and told the client it had been taken.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownBookingAtSlot } from '../lib/conciergeOwnBooking.js';

const VET = 'vet-a';
const KITTEN = 'pet-kitten';
const OLDER = 'pet-older';

test('a slot this pet was just booked into counts as booked, not taken', () => {
  const rows = [{ id: 'appt-1', patient_id: KITTEN, vet_id: VET }];
  assert.deepEqual(ownBookingAtSlot(rows, { patientId: KITTEN, vetId: VET }), { samePet: true, appointmentId: 'appt-1' });
});

test("a slot held by the client's other pet is named as theirs", () => {
  const rows = [{ id: 'appt-2', patient_id: OLDER, vet_id: VET }];
  assert.deepEqual(ownBookingAtSlot(rows, { patientId: KITTEN, vetId: VET }), { samePet: false, appointmentId: 'appt-2', patientId: OLDER });
});

test('another vet at the same time, or nothing at all, is not theirs', () => {
  assert.equal(ownBookingAtSlot([{ id: 'appt-3', patient_id: KITTEN, vet_id: 'vet-b' }], { patientId: KITTEN, vetId: VET }), null);
  assert.equal(ownBookingAtSlot([], { patientId: KITTEN, vetId: VET }), null);
  assert.equal(ownBookingAtSlot(null, { patientId: KITTEN, vetId: VET }), null);
});

import { inviteDecision } from '../lib/appInvite.js';

// Thread 7a14e6b6, 12 Dec: a stray struggling to breathe, handed to the
// team at 17:24, the client wrote again at 17:35 that no one picked up the
// phone, and at 18:08 she was sent the app invite. Unflagged by then.
test('no app invite while a handover is still unanswered', () => {
  const at = (t) => new Date(`2026-12-12T${t}:00+04:00`).toISOString();
  const rows = [
    { sender: 'client', body: '[two sick strays, one struggling to breathe]', created_at: at('17:23') },
    { sender: 'ai', is_notice: true, body: "I've passed on to the team straight away...", created_at: at('17:24') },
    { sender: 'client', body: "I am calling and there is no answer...", created_at: at('17:35') },
  ];
  const client = { client_app_last_seen_at: null, app_invite_count: 0, app_invited_at: null };
  const now = Date.parse(at('18:08'));
  assert.deepEqual(inviteDecision({ client, rows, livingPets: 2, flagged: false, now }), { send: false, reason: 'waiting on staff' });
  // Once the team has written, the invite can go as before.
  const answered = [...rows, { sender: 'staff', body: '[reply]', created_at: at('17:36') }];
  assert.equal(inviteDecision({ client, rows: answered, livingPets: 2, flagged: false, now }).send, true);
});

// Concierge review 17 Dec: quick replies start overlapping runs; one acted
// and stayed silent, and the next didn't know (threads acd18435, 15 Dec
// 16:28, a consult cancelled in between; b365fa7d, 16 Dec 17:38, a
// castration and dental booked in between).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recentChangeNote, JUST_CHANGED_MINUTES } from '../lib/conciergeSituation.js';

const now = Date.parse('2026-12-15T16:28:41+04:00');

test('a cancelled appointment is shown as cancelled, not left out', () => {
  assert.match(recentChangeNote({ status: 'cancelled', created_at: '2026-12-15T09:10:47+04:00', booking_source: 'staff' }, now), /CANCELLED/);
});

test('a booking made in this chat moments ago is marked as booked by the assistant', () => {
  const appt = { status: 'booked', booking_source: 'whatsapp_ai', created_at: new Date(now - 17000).toISOString() };
  assert.match(recentChangeNote(appt, now), /You booked this in this chat/);
});

test('older bookings, and staff bookings, carry no note', () => {
  assert.equal(recentChangeNote({ status: 'booked', booking_source: 'whatsapp_ai', created_at: new Date(now - (JUST_CHANGED_MINUTES + 1) * 60000).toISOString() }, now), '');
  assert.equal(recentChangeNote({ status: 'booked', booking_source: 'staff', created_at: new Date(now - 60000).toISOString() }, now), '');
});

import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../lib/whatsappConcierge.js', import.meta.url), 'utf8');

// Thread 345a5a4d, 14 Dec 11:10: asked to move a Sunday consult to today,
// it offered six times this afternoon, then refused the one picked.
test("the instructions rule out offering today's times for a move", () => {
  assert.match(src, /moving ANY booking to a time later today: never offer today's times for a move/);
});

test('what is on file now includes cancelled appointments, marked', () => {
  assert.doesNotMatch(src.slice(src.indexOf('async function loadClientFacts'), src.indexOf('async function toolListUpcomingAppointments')), /\.neq\('status', 'cancelled'\)/);
});

// Thread c5fb6d9a, 14 Dec 10:19: "can I reschedule" about a 10:00 consult.
test("what is on file starts at the beginning of today, so this morning's consult is seen", () => {
  assert.match(src, /gte\('start_time', new Date\(Date\.parse\(`\$\{todayUae\}T00:00:00\+04:00`\)\)/);
  assert.match(src, /Its time has already passed today/);
});

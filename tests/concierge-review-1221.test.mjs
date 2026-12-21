// Concierge review 21 Dec.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sweepAction } from '../lib/clientAcknowledgement.js';
import { wentHomeLines, stillWithUs, RECENT_DISCHARGE_DAYS } from '../lib/conciergeSituation.js';

const at = (uae) => `${uae}+04:00`;
const row = (sender, uae, body, extra = {}) => ({ sender, created_at: at(uae), body, ...extra });

// Thread a51960d5, 20 Dec: staff sent a prescription at 13:37, the client
// wrote "Thankyou" at 14:01 (held for staff, who were active), and at 14:35
// the 5-minute sweep ran the AI, which sent "You're welcome" 34 minutes on.
const thanked = [
  row('staff', '2026-12-20T13:37:48', "Here is Pet's prescription from Europets Clinic (RX-000007), to show at the pharmacy: https://example.test/rx.pdf"),
  row('client', '2026-12-20T14:01:44', 'Thankyou'),
];

test('the sweep leaves a thank-you held for staff alone, even after they have gone', () => {
  assert.equal(sweepAction(thanked, Date.parse(at('2026-12-20T14:05:00'))), 'done');
  assert.equal(sweepAction(thanked, Date.parse(at('2026-12-20T14:35:00'))), 'done');
});

test('reactions, emoji and stickers are left alone too', () => {
  const now = Date.parse(at('2026-12-20T15:00:00'));
  assert.equal(sweepAction([...thanked, row('client', '2026-12-20T14:40:20', 'Reacted ❤️')], now), 'done');
  assert.equal(sweepAction([thanked[0], row('client', '2026-12-20T14:02:00', '🙏🙏')], now), 'done');
  assert.equal(sweepAction([thanked[0], row('client', '2026-12-20T14:02:00', '', { media_type: 'image', media_url: 'https://x.test/a.webp' })], now), 'done');
});

test('a real question still waits for staff, then gets its run', () => {
  const asked = [thanked[0], row('client', '2026-12-20T14:01:44', 'Thank you, how often should I give it?')];
  assert.equal(sweepAction(asked, Date.parse(at('2026-12-20T14:05:00'))), 'wait');
  assert.equal(sweepAction(asked, Date.parse(at('2026-12-20T14:35:00'))), 'run');
  // A photo always needs someone to look at it.
  assert.equal(sweepAction([thanked[0], row('client', '2026-12-20T14:02:00', '', { media_type: 'image', media_url: 'https://x.test/a.jpg' })], Date.parse(at('2026-12-20T14:35:00'))), 'run');
});

test('a thank-you after an unanswered question is not "done": the question still waits', () => {
  const rows = [
    row('ai', '2026-12-20T10:00:00', 'Hi! How can I help?'),
    row('client', '2026-12-20T10:01:00', 'What time can I collect her?'),
    row('ai', '2026-12-20T10:01:10', "I've passed this to the team.", { is_notice: true }),
    row('client', '2026-12-20T10:02:00', 'Thanks'),
  ];
  assert.equal(sweepAction(rows, Date.parse(at('2026-12-20T10:30:00'))), 'run');
});

// Thread 404348a1: the pet went home on 19 Dec at 09:54; on 21 Dec at 07:56
// the owner asked whether Dr Jim was in and was told the team had his
// messages "about Loyal's discharge time".
const dayTime = (iso) => {
  const d = new Date(iso);
  return {
    date: d.toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' }),
    weekday: d.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'Asia/Dubai' }),
    time: d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' }),
  };
};
const now = Date.parse(at('2026-12-21T07:56:29'));
const stays = [
  { kind: 'hospitalization', admitted_at: at('2026-12-14T14:20:30'), discharged_at: at('2026-12-19T09:54:44'), patients: { name: 'Pet' } },
  { kind: 'hospitalization', admitted_at: at('2026-12-14T10:46:19'), discharged_at: at('2026-12-14T14:20:33'), patients: { name: 'Pet' } },
];

test('a pet that went home two days ago is shown as gone home, once', () => {
  assert.equal(stillWithUs(stays[0], now), false);
  const lines = wentHomeLines(stays, now, dayTime);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^- Pet went home from our hospital on Saturday 2026-12-19 at 09:54 and is not with us now/);
});

test('not when the pet is back in with us, and not after a few days', () => {
  const back = [...stays, { kind: 'hospitalization', admitted_at: at('2026-12-20T12:00:00'), discharged_at: null, patients: { name: 'Pet' } }];
  assert.deepEqual(wentHomeLines(back, now, dayTime), []);
  const later = now + (RECENT_DISCHARGE_DAYS + 1) * 86400000;
  assert.deepEqual(wentHomeLines(stays, later, dayTime), []);
});

import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../lib/whatsappConcierge.js', import.meta.url), 'utf8');
const facts = src.slice(src.indexOf('async function loadClientFacts'), src.indexOf('async function toolListUpcomingAppointments'));

test('what is on file looks back at recent stays, and only current ones are "with us right now"', () => {
  assert.match(facts, /RECENT_DISCHARGE_DAYS \* 86400000/);
  assert.match(facts, /wentHomeLines\(stays/);
  assert.match(facts, /\.filter\(\(h\) => stillWithUs\(h, now\)\)\) \{/);
});

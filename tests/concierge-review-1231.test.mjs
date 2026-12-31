// Concierge review 31 Dec.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  staffRepliedRecently,
  isStaffConversation,
  heldForStaff,
  sweepAction,
  noticeCoversWait,
  noticeNotNeeded,
  silentHandoverNeedsNotice,
} from '../lib/clientAcknowledgement.js';
import { describeSituation } from '../lib/conciergeSituation.js';

const source = await readFile(new URL('../lib/whatsappConcierge.js', import.meta.url), 'utf8');
const fnSource = source.match(/export function staffRecentlyEngaged[\s\S]*?\n}\n/)[0].replace('export ', '');
const staffRecentlyEngaged = new Function('staffRepliedRecently', 'isStaffConversation', `${fnSource}\nreturn staffRecentlyEngaged;`)(
  staffRepliedRecently,
  isStaffConversation
);

const at = (uae) => `${uae}+04:00`;
const row = (sender, uae, body, extra = {}) => ({ sender, created_at: at(uae), body, ...extra });

// Thread d63592cc, 29 Dec: staff moved the surgery at 09:50, the client
// answered, the AI confirmed the drop-off time at 10:25, and at 10:27 the
// client asked roughly how much it would cost. A money question: handed
// over, with the notice held back because staff had written within the
// hour. But with the AI's reply after the staff message the run didn't
// count staff as in the thread, so it marked the thread handled and the
// sweep never came back to it: no reply until staff wrote at 12:47.
const surgery = [
  row('staff', '2026-12-29T09:50:00', "Good morning, I will move Rainbow's surgery on Sunday."),
  row('client', '2026-12-29T10:24:30', 'Yes good'),
  row('client', '2026-12-29T10:25:00', 'So Sunday I will bring her 9.30 like this'),
  row('ai', '2026-12-29T10:25:15', 'Yes, Rainbow\'s surgery is on Sunday 3 January. You can bring her any time between 8:00 and 10:00 AM, so 9:30 is fine.'),
  row('client', '2026-12-29T10:26:00', 'Reacted 👍🏻'),
  row('client', '2026-12-29T10:26:10', 'Okay'),
  row('client', '2026-12-29T10:26:20', 'Thanks'),
  row('client', '2026-12-29T10:27:00', 'May I know how much will it be approximately'),
];
const priceRun = Date.parse(at('2026-12-29T10:27:10'));

test('a notice held back because staff wrote within the hour leaves the thread for the sweep', () => {
  // The AI's reply comes after the staff message: not "staff in the thread"...
  assert.equal(staffRecentlyEngaged(surgery, priceRun), false);
  // ...but the notice is held back because staff wrote 37 minutes ago.
  assert.equal(staffRepliedRecently(surgery, priceRun), true);
  assert.equal(noticeNotNeeded(surgery, priceRun), true);
  // So the run is marked staff-active, and the handover is held for staff.
  assert.match(source, /if \(!force && !aiOwnsThread && \(staffEngaged \|\| staffRepliedRecently\(rows, now\)\)\) trace\.staffActive = true;/);
  assert.equal(heldForStaff({ action: 'handover', trace: { staffActive: true } }), true);
});

test('and the sweep runs it again once staff have gone quiet, with a notice allowed', () => {
  assert.equal(sweepAction(surgery, Date.parse(at('2026-12-29T10:40:00'))), 'wait');
  const later = Date.parse(at('2026-12-29T10:56:00'));
  assert.equal(sweepAction(surgery, later), 'run');
  assert.equal(noticeCoversWait(surgery, later), false);
  assert.equal(silentHandoverNeedsNotice(surgery, later), true);
});

// Thread c346d016, 29 Dec: told at 09:58 the team would find a later time
// today; staff offered 4:30 at 12:50; "Sure" at 13:04; then at 13:58 the
// client asked what time she could bring the cat tomorrow morning instead.
// The AI's run at 13:59 sent nothing, and nobody answered until 17:11.
const oreo = [
  row('client', '2026-12-29T09:58:00', 'Later time today please'),
  row('ai', '2026-12-29T09:58:20', "No problem, I've asked the team to find Oreo a later time today for her vaccine and check-up. They'll come back to you here as soon as they can.", { is_notice: true }),
  row('staff', '2026-12-29T12:50:00', 'Hi good afternoon. How about 4:30pm with Dr. Eva?'),
  row('client', '2026-12-29T13:04:00', 'Sure'),
  row('client', '2026-12-29T13:58:30', 'My dear tomorrow at what time I can bring her for her vaccine in the morning.'),
];
const oreoRun = Date.parse(at('2026-12-29T13:59:00'));

test('staff having written an hour ago is not staff in the thread: the client is answered', () => {
  assert.equal(staffRecentlyEngaged(oreo, oreoRun), false);
  const situation = describeSituation({ rows: oreo, now: oreoRun });
  assert.match(situation, /A member of staff wrote last \(at 12:50\) but isn't in the conversation now/);
  assert.match(situation, /Never leave it unanswered because staff wrote earlier/);
  // A handover with nothing written still gets the short fixed line.
  assert.equal(silentHandoverNeedsNotice(oreo, oreoRun), true);
  assert.match(source, /rawMessage \|\| \(silentHandoverNeedsNotice\(rows, now\) \? fallbackHoldingText\(now\) : null\)/);
  assert.match(source, /Leave message_to_client empty only if they've already been told in this wait/);
});

test('but no extra line while staff are in the thread, after a notice, or for a thank-you', () => {
  // 15 minutes after the staff message: staff are there.
  const inThread = oreo.slice(0, 4);
  const soon = Date.parse(at('2026-12-29T13:05:00'));
  assert.equal(silentHandoverNeedsNotice(inThread, soon), false);
  assert.doesNotMatch(describeSituation({ rows: inThread, now: soon, staffEngaged: true }), /isn't in the conversation now/);
  // Only "Sure" since the staff message, an hour on: nothing to answer.
  assert.equal(silentHandoverNeedsNotice(inThread, Date.parse(at('2026-12-29T14:10:00'))), false);
  // A notice already went out in this wait.
  const told = [
    row('client', '2026-12-29T12:52:00', 'I tried to call already, but no one answered'),
    row('ai', '2026-12-29T12:52:20', "Thank you, I've passed the X-rays to the team.", { is_notice: true }),
    row('client', '2026-12-29T13:13:00', 'Why no one is answering on the call ?'),
  ];
  assert.equal(silentHandoverNeedsNotice(told, Date.parse(at('2026-12-29T13:13:30'))), false);
});

// A new client, 29 Dec: a stray cat in pain, three notices between 12:34
// and 12:52, then "Sorry but with whom I'm talking right now ? Can u book
// appointment for me or no. ?" at 12:53 got nothing. The rules already said
// to be honest when asked directly; the handover and the notice limit left
// it unanswered.
test('"who am I talking to?" is answered, even after a handover and notices', () => {
  assert.match(source, /If the client asks who they're talking to, or whether this is a person, a bot or an AI, answer that yourself \(option 1\)/);
  assert.match(source, /even after a handover or a holding message: you're the clinic's AI assistant/);
  assert.match(source, /A question about who they're talking to is never left unanswered\./);
});

// Concierge review 24 Dec.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { staffRepliedRecently, isStaffConversation, heldForStaff, sweepAction, noticeCoversWait, secondNoticeAllowed, urgentNoticeAllowed } from '../lib/clientAcknowledgement.js';
import { describeSituation } from '../lib/conciergeSituation.js';

const source = await readFile(new URL('../lib/whatsappConcierge.js', import.meta.url), 'utf8');
const fnSource = source.match(/export function staffRecentlyEngaged[\s\S]*?\n}\n/)[0].replace('export ', '');
const staffRecentlyEngaged = new Function('staffRepliedRecently', 'isStaffConversation', `${fnSource}\nreturn staffRecentlyEngaged;`)(
  staffRepliedRecently,
  isStaffConversation
);

const at = (uae) => `${uae}+04:00`;
const row = (sender, uae, body, extra = {}) => ({ sender, created_at: at(uae), body, ...extra });

// Thread d63592cc, 23 Dec: staff offered the next free time at 08:19; the
// client answered at 09:10 with three messages. The first one's run handed
// the thread over (staff in the thread, so no notice) and was held for
// staff. The next two runs then saw a thread "handed over" after the staff
// reply, not "staff in the thread", so they marked it handled, and the
// sweep never came back to it once staff had gone quiet.
const rainbow = [
  row('client', '2026-12-22T23:43:10', 'Good evening I want to rebook appointment for my cat with Dr. Jim for her eye issue'),
  row('ai', '2026-12-22T23:43:30', "I've passed your request to the team, they'll get back to you when we open at 8:00.", { is_notice: true }),
  row('client', '2026-12-23T06:10:00', 'Reacted 👍🏻'),
  row('staff', '2026-12-23T08:19:00', 'Good morning, hope you are well. The next availability of Dr. Jim is next week Tuesday, 29 December at 9:30'),
  row('client', '2026-12-23T09:10:20', "Can't I have in weekend"),
  row('client', '2026-12-23T09:10:40', 'For surgery Dr Nada Already saw my cat And recommended surgery'),
  row('client', '2026-12-23T09:10:57', 'Her Name is Rainbow'),
];
const lastRun = Date.parse(at('2026-12-23T09:11:07'));

test('a burst answered to staff is still held for staff after its first message hands it over', () => {
  // Staff wrote 52 minutes earlier: they are in the thread.
  assert.equal(staffRecentlyEngaged(rainbow, lastRun), true);
  // The concierge marks the run as staff-active when handed over too.
  // (Since 31 Dec: whenever staff wrote within the hour, which covers this.)
  assert.match(source, /if \(!force && !aiOwnsThread && \(staffEngaged \|\| staffRepliedRecently\(rows, now\)\)\) trace\.staffActive = true;/);
  assert.equal(staffRepliedRecently(rainbow, lastRun), true);
  assert.equal(heldForStaff({ action: 'handover', trace: { staffActive: true } }), true);
});

test('and once staff have gone quiet, the sweep runs it again instead of leaving it', () => {
  assert.equal(sweepAction(rainbow, Date.parse(at('2026-12-23T09:15:00'))), 'wait');
  assert.equal(sweepAction(rainbow, Date.parse(at('2026-12-23T09:45:00'))), 'run');
  // That run may send a notice: nothing in this wait told her yet.
  assert.equal(noticeCoversWait(rainbow, Date.parse(at('2026-12-23T09:45:00'))), false);
});

// A new client's thread, 23 Dec: told at 10:08 that the team knew she'd be
// 10 minutes late; at 16:06 she asked how her dog was and when to collect
// him, and the AI handed over with nothing sent.
const late = [
  row('client', '2026-12-23T10:08:00', "Hello! I have Major's appointment this morning but i'm running 10 minutes late, i'll be there by 10:30 :)"),
  row('ai', '2026-12-23T10:08:20', "Thanks for letting us know! I've told the team you'll be there with Major at around 10:30.", { is_notice: true }),
  row('client', '2026-12-23T16:06:44', 'Hello! Just wanted to check on major and when I can pick him up?'),
];
const askedAt = Date.parse(at('2026-12-23T16:06:50'));

test('"already told" no longer reads as "say nothing" when the new message is a new question', () => {
  const text = describeSituation({ rows: late, now: askedAt, unregistered: true });
  assert.match(text, /already been told \(at 10:08\)/);
  assert.match(text, /something new and different that needs a person[^.]*hand_to_staff with new_question set/);
  // The code lets that one more notice through.
  assert.equal(noticeCoversWait(late, askedAt), true);
  assert.equal(secondNoticeAllowed(late, askedAt), true);
});

// Thread 404348a1, 21 Dec: "Can u call me now pls" got "we'll ring you; if
// it's urgent you can also call us", then "This number is not working" got
// a second notice. Then, in Tagalog: Dr Jim is needed today or tomorrow to
// operate again, it's urgent, she won't survive until Thursday. Nothing
// for three and a half hours: the earlier "call us" read as the urgent line
// already said.
const callMe = [
  row('staff', '2026-12-21T09:58:00', "Upon checking with our records. We haven't done any test with Loyal."),
  row('client', '2026-12-21T12:55:10', 'Can u call me now pls'),
  row('ai', '2026-12-21T12:55:30', "Hi, I've asked the team to call you about Loyal, and they'll ring you as soon as they can. If it's urgent, you can also call us on +971500000000.", { is_notice: true }),
  row('client', '2026-12-21T13:22:40', 'This number is not working also'),
  row('ai', '2026-12-21T13:23:00', "Sorry you couldn't get through on the phone. I've let the team know, and they'll call you on this number as soon as they can.", { is_notice: true }),
  row('client', '2026-12-21T13:24:30', 'Urgent po kasi'),
  row('client', '2026-12-21T13:25:10', 'Hindi po sya magsusurvive till Thursday'),
];

test('a pet in danger after a "call me" notice still gets its reply', () => {
  assert.equal(urgentNoticeAllowed(callMe, Date.parse(at('2026-12-21T13:25:20'))), true);
});

test('a "call us" said about the pet being unwell still counts as said', () => {
  const told = [
    ...callMe.slice(0, 2),
    row('ai', '2026-12-21T12:55:30', "I'm sorry she's struggling. If she gets worse, please call us straight away.", { is_notice: true }),
    row('client', '2026-12-21T13:25:10', 'She is still not eating'),
  ];
  assert.equal(urgentNoticeAllowed(told, Date.parse(at('2026-12-21T13:25:20'))), false);
});

// Concierge review 28 Dec: real threads, anonymised.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withoutDraftReference } from '../lib/draftReference.js';
import { describeSituation, wentHomeLines } from '../lib/conciergeSituation.js';

const at = (uae) => `${uae}+04:00`;
const row = (sender, uae, body, extra = {}) => ({ sender, created_at: at(uae), body, ...extra });
const src = readFileSync(new URL('../lib/whatsappConcierge.js', import.meta.url), 'utf8');

// 4e49f664, 27 Dec 17:27: "What about 31 of December? Afternoon" got "You're
// right, there are open times on Thursday 31 December." c53b651b, 26 Dec
// 12:09: "Can you please book 2nd of January as follow up with Dr Nada" got
// "Sorry, I should have listed these." Neither client had said anything of
// the kind: the AI was answering the availability check that sent its first
// draft ("Dr. Nada isn't available...") back.
test('a reply redone after the availability check loses its apology for the draft', () => {
  assert.equal(
    withoutDraftReference("You're right, there are open times on Thursday 31 December. It's only Dr. Jim who has nothing free that day."),
    "There are open times on Thursday 31 December. It's only Dr. Jim who has nothing free that day."
  );
  assert.equal(
    withoutDraftReference('Sorry, I should have listed these. On Saturday 2 January there are open times at 9:30, 9:45, 10:30 and 10:45 AM, all with Dr. Jim.'),
    'On Saturday 2 January there are open times at 9:30, 9:45, 10:30 and 10:45 AM, all with Dr. Jim.'
  );
  // A plain "you're right" that is the whole answer is kept.
  assert.equal(withoutDraftReference("You're right."), "You're right.");
});

test('the availability check marks its redo as one, and tells it the client saw nothing', () => {
  const guard = src.slice(src.indexOf('if (!answerSimpleOnly && soundsLikeNoAvailability'), src.indexOf('if (await checkFirst(`Send this reply'));
  assert.match(guard, /redone = true;/);
  assert.equal((guard.match(/Not sent: the client has not seen that draft/g) || []).length, 2);
  assert.doesNotMatch(guard, /`That's not correct/);
  // And the out-of-rounds reply is cleaned the same way.
  assert.match(src, /if \(text\) return \{ action: 'reply', reply: withoutDashes\(withoutProcessTalk\(redone \? withoutDraftReference\(text\) : text\)\), trace \};/);
});

// New client A, 25 to 26 Dec: a cat with a possible obstruction at 19:52
// (handed over, closed). At 20:46 "can we come tonight", at 21:21 "I'd like
// to book for tomorrow morning", at 09:27 "I would like to bring her in
// today". Three times she was told the team would send her our new-client
// form; nobody did. Once handed over, a number not on file ran with only
// hand_to_staff and stay_silent: no send_intake_link.
test('a number not on file keeps its new-client form after a handover', () => {
  const decideOnly = src.match(/const DECIDE_ONLY_TOOLS = TOOLS_FOR_MODEL\.filter\(\(t\) => (.*)\);/)[1];
  assert.match(decideOnly, /'send_intake_link'/);
  const rows = [
    row('client', '2026-12-25T19:52:30', 'Hello, I would like to know if your clinic performs endoscopy for cats.'),
    row('ai', '2026-12-25T19:53:10', "I've passed your question about endoscopy to our team, and they'll reply when we open tomorrow at 8:00 AM.", { is_notice: true }),
    row('client', '2026-12-26T09:27:40', 'Good morning, I would like to bring Pet for a consultation and an abdominal ultrasound.'),
  ];
  const situation = describeSituation({ rows, now: Date.parse(at('2026-12-26T09:28:00')), handedOver: true, unregistered: true });
  assert.match(situation, /call send_intake_link and put the link in your reply/);
  assert.match(situation, /Never say the team will send them the form/);
  // A client on file is told nothing of the sort.
  assert.doesNotMatch(describeSituation({ rows, now: Date.parse(at('2026-12-26T09:28:00')), handedOver: true }), /send_intake_link/);
});

// e3d6cb2f, 26 Dec 17:40: "When can I come to take Pet" after her spay got
// "our records show Pet went home at 2:28 PM today". The day procedure was
// closed at 14:28; the owner hadn't come yet.
const dayTime = (iso) => {
  const d = new Date(iso);
  return {
    date: d.toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' }),
    weekday: d.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'Asia/Dubai' }),
    time: d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' }),
  };
};
const spay = [{ kind: 'day_procedure', admitted_at: at('2026-12-26T09:43:29'), discharged_at: at('2026-12-26T14:28:01'), patients: { name: 'Pet' } }];

test('a stay discharged today is not said to have gone home', () => {
  const [line] = wentHomeLines(spay, Date.parse(at('2026-12-26T17:40:30')), dayTime);
  assert.match(line, /^- Pet was discharged from our day procedure today at 14:28/);
  assert.match(line, /never say they went home or were picked up/);
  assert.doesNotMatch(line, /went home from/);
});

test('from the next day on it reads as gone home, as before', () => {
  const [line] = wentHomeLines(spay, Date.parse(at('2026-12-27T09:00:00')), dayTime);
  assert.match(line, /^- Pet went home from our day procedure on Saturday 2026-12-26 at 14:28 and is not with us now/);
});

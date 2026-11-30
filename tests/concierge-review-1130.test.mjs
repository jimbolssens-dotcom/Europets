// Concierge review 30 Nov: real replies and messages, anonymised.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withoutDraftReference } from '../lib/draftReference.js';
import { debounceFor, isBareGreeting, GREETING_DEBOUNCE_MS, DEBOUNCE_MS } from '../lib/conciergeDebounce.js';

test('a redone reply loses the apology for a draft the client never saw', () => {
  assert.equal(
    withoutDraftReference("You're right [name], sorry, I should have put it better. There are plenty of open times this Sunday, 29 November."),
    'There are plenty of open times this Sunday, 29 November.'
  );
  assert.equal(withoutDraftReference("You're right, sorry, I should have included those. Dr. Jim isn't free on Thursday."), "Dr. Jim isn't free on Thursday.");
  assert.equal(
    withoutDraftReference('Sorry, I should have given you the full picture for Thursday 3 December. Dr. Jim isn\'t free that day.'),
    "Dr. Jim isn't free that day."
  );
  assert.equal(
    withoutDraftReference("I'll send the reply as written below. Of course! Please fill in this short form first."),
    'Of course! Please fill in this short form first.'
  );
});

test('an ordinary reply, or an apology about something real, is left alone', () => {
  for (const t of [
    "Sorry for the wait. The team has your message and will reply as soon as they can.",
    "I'm so sorry to hear about the swelling. I've passed it to the team.",
    'Dr Jim has times on Tuesday 1 Dec: 10:00 or 10:15 am.',
  ]) assert.equal(withoutDraftReference(t), t);
  assert.equal(withoutDraftReference("You're right, sorry, I should have included those."), "You're right, sorry, I should have included those.");
});

test('"Hib", "Hi gm" and "Hi dear" wait for the question that follows', () => {
  for (const g of ['Hib', 'Hi gm', 'Hi dear', 'gm']) assert.ok(isBareGreeting(g), g);
  assert.equal(debounceFor('Hi gm'), GREETING_DEBOUNCE_MS);
  for (const q of ['Male cat for neutering nd vaccine how much this would cost?', 'Hi dear, yesterday we asked for an appointment'])
    assert.equal(debounceFor(q), DEBOUNCE_MS, q);
});

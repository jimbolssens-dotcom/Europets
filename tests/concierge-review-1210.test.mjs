// Concierge review 10 Dec: real replies, anonymised.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withoutProcessTalk } from '../lib/draftReference.js';

test('the AI no longer tells the client about its own checking', () => {
  assert.equal(withoutProcessTalk('I checked again and these morning times are open for [pet] today: - 9:30 AM'), 'These morning times are open for [pet] today: - 9:30 AM');
  assert.equal(withoutProcessTalk("I've checked again. Dr. Jim isn't free on Saturday 12 or Sunday 13 December."), "Dr. Jim isn't free on Saturday 12 or Sunday 13 December.");
  assert.equal(withoutProcessTalk("I checked before replying: [pet]'s appointment is already on file for Sunday 13 December at 12:00."), "[pet]'s appointment is already on file for Sunday 13 December at 12:00.");
});

test('what the client needs to know stays', () => {
  for (const t of [
    "I've checked tomorrow (Tuesday 8 Dec) again. In the morning, Dr Jim has one opening: 10:45 AM.",
    "I've checked our records. All three cats are booked tomorrow morning.",
    'Dr. Jim has two times free this Saturday.',
    'I checked again',
  ]) assert.equal(withoutProcessTalk(t), t);
});

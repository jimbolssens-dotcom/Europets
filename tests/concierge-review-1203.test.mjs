// Concierge review 3 Dec: a real thread, anonymised.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { debounceFor, isBareGreeting, GREETING_DEBOUNCE_MS, DEBOUNCE_MS } from '../lib/conciergeDebounce.js';

// "السلام عليكم" at 20:18:13, "في سونار للقطط" (do you do ultrasound for
// cats) at 20:18:18: the greeting's reply went out at 20:18:19.
test('an Arabic greeting waits for the question that follows', () => {
  for (const g of ['السلام عليكم', 'السلام عليكم ورحمة الله', 'مرحبا', 'مرحباً', 'أهلا', 'اهلا وسهلا', 'صباح الخير', 'مساء الخير 🙏'])
    assert.ok(isBareGreeting(g), g);
  assert.equal(debounceFor('السلام عليكم'), GREETING_DEBOUNCE_MS);
  for (const q of ['في سونار للقطط', 'السلام عليكم، هل عندكم سونار للقطط؟', 'صباح الخير، قطتي لا تأكل'])
    assert.equal(debounceFor(q), DEBOUNCE_MS, q);
});

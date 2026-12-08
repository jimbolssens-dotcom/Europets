import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveMedia } from '../lib/socialReorder.js';

const media = ['a', 'b', 'c', 'd'].map((p) => ({ path: p }));

test('moving a photo carries its cover, reel line, subtitles and layout pick with it', () => {
  const out = moveMedia({ media, cover_index: 1, reel_lines: ['A', 'B', 'C', 'D'], layout: { kind: 'before_after', items: [3, 1] }, subs: { 3: 'subs-d' } }, 3, 0);
  assert.deepEqual(out.media.map((m) => m.path), ['d', 'a', 'b', 'c']);
  assert.equal(out.media[out.cover_index].path, 'b');
  assert.deepEqual(out.reel_lines, ['D', 'A', 'B', 'C']);
  assert.deepEqual(out.layout.items.map((i) => out.media[i].path), ['d', 'b']);
  assert.deepEqual(out.subs, { 0: 'subs-d' });
});

test('one step to the right, and moves that change nothing', () => {
  const out = moveMedia({ media, cover_index: 0, reel_lines: [], layout: null, subs: {} }, 0, 1);
  assert.deepEqual(out.media.map((m) => m.path), ['b', 'a', 'c', 'd']);
  assert.equal(out.cover_index, 1);
  assert.equal(out.layout, null);
  assert.equal(moveMedia({ media, cover_index: 0 }, 2, 2), null);
  assert.equal(moveMedia({ media, cover_index: 0 }, 0, 9), null);
});

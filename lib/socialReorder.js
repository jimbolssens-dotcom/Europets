// lib/socialReorder.js
// Moving a photo or clip in a Social post (Jim, 8 Dec): the post goes out
// cover first, then the rest in this order, so changing the order of
// post.media changes the post. Everything that points at a file by its
// position moves with it: the cover, the Reel's lines, the clips'
// subtitles and the layout's picks. Pure, so it can be tested.

// The new position of each old position after moving `from` to `to`.
export function reorderMap(length, from, to) {
  const order = Array.from({ length }, (_, i) => i);
  const [moved] = order.splice(from, 1);
  order.splice(to, 0, moved);
  const newIndexOf = new Array(length);
  order.forEach((oldIndex, newIndex) => {
    newIndexOf[oldIndex] = newIndex;
  });
  return { order, newIndexOf };
}

// { media, cover_index, reel_lines, layout, subs } -> the same, reordered.
// subs is a map { [mediaIndex]: subtitles }.
export function moveMedia({ media, cover_index, reel_lines, layout, subs }, from, to) {
  const length = (media || []).length;
  if (from === to || from < 0 || to < 0 || from >= length || to >= length) return null;
  const { order, newIndexOf } = reorderMap(length, from, to);
  const lines = Array.isArray(reel_lines) ? reel_lines : [];
  return {
    media: order.map((i) => media[i]),
    cover_index: Number.isInteger(cover_index) && cover_index < length ? newIndexOf[cover_index] : cover_index,
    reel_lines: order.map((i) => lines[i] ?? null),
    layout: layout ? { ...layout, items: (layout.items || []).map((i) => newIndexOf[i] ?? i) } : layout,
    subs: Object.fromEntries(Object.entries(subs || {}).map(([i, s]) => [newIndexOf[Number(i)], s])),
  };
}

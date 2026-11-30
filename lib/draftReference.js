// lib/draftReference.js
// When the second look sends a draft back (lib/conciergeSecondLook.js),
// the client has seen nothing of it, and the redo is told not to mention
// it. It still did now and then: "You're right Emmanuelle, sorry, I should
// have put it better." as the answer to "is Jim working on Sunday?", and
// "I'll send the reply as written below." sent to a client word for word
// (concierge review 30 Nov). A redone reply loses such an opening sentence
// before it goes out. Pure, so it can be tested.

const OPENERS = [
  // An instruction to itself.
  /^i'?ll send (?:the|this|my) reply as written(?: below)?[.:!]?\s*/i,
  // An apology for a draft the client never saw.
  /^(?:you'?re (?:absolutely |quite )?right|sorry|apologies|my apologies)\b[^.!?\n]{0,80}?\b(?:should have|put it better|included|left (?:that|those|it) out|missed|full picture|got (?:that|it) wrong)\b[^.!?\n]*[.!?]\s*/i,
];

export function withoutDraftReference(text) {
  let out = String(text || '');
  for (let i = 0; i < 2; i++) {
    const before = out;
    for (const re of OPENERS) out = out.replace(re, '');
    if (out === before) break;
  }
  out = out.trim();
  // Never send nothing: keep the original if that's all there was.
  return out ? out.charAt(0).toUpperCase() + out.slice(1) : String(text || '').trim();
}

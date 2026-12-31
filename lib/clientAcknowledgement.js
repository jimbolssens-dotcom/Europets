// lib/clientAcknowledgement.js
// When the automatic "a member of our team will be with you shortly" /
// "still with our team" notices should stay quiet. Pure, so it can be
// tested directly (tests/client-acknowledgement.test.mjs).

import { clinicPeriodKey } from './clinicHours.js';
//
// A real incident: a client asked about a dog food, the AI handed it to
// staff, and every "Thank you", "Thanks", "Ok" after that got its own
// "Still with our team" line. Then staff answered, the client said
// "Great!" and "Thanks a ton !!", and got "a member of our team will be
// with you shortly" all over again for a conversation that was finished.

const ACK_CORE = new Set([
  'thanks', 'thank', 'thankyou', 'thanku', 'thx', 'thnx', 'tnx', 'ty', 'tq', 'tysm',
  'ok', 'okay', 'okey', 'okie', 'oki', 'k', 'kk', 'okk', 'okayy',
  'great', 'perfect', 'cool', 'noted', 'sure', 'alright', 'awesome', 'amazing',
  'wonderful', 'lovely', 'nice', 'good', 'fine', 'super', 'excellent', 'brilliant',
  'appreciate', 'appreciated', 'cheers', 'received', 'understood', 'gotcha',
  'shukran', 'merci', 'gracias', 'danke', 'bye',
]);

const ACK_FILLER = new Set([
  ...ACK_CORE,
  'you', 'u', 'yu', 'it', 'is', 'that', 'this', 'so', 'very', 'much', 'many', 'a', 'ton', 'tons', 'lot', 'lots',
  'again', 'dear', 'doc', 'dr', 'doctor', 'team', 'guys', 'all', 'everyone', 'sir', 'madam', 'maam',
  'see', 'soon', 'then', 'there', 'later', 'got', 'yes', 'yep', 'yeah', 'yup', 'sounds', 'will', 'do',
  'have', 'day', 'evening', 'night', 'morning', 'afternoon', 'weekend', 'and', 'for', 'the', 'help',
  'your', 'really', 'too', 'just', 'oh', 'ah', 'wow', 'haha', 'hehe', 'well', 'news', 'job',
  'tomorrow', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
]);

// True when a message is nothing but a thank-you / "ok" / emoji: nothing
// for anyone to answer, so no notice and no fresh handover for it.
export function isAcknowledgementOnly(text) {
  const raw = String(text || '').trim();
  if (!raw) return false;
  if (raw.length > 80) return false;
  if (raw.includes('?')) return false;
  // A time, a date or an amount is an answer ("Thanks 10:30", "Ok 5pm"),
  // not a thank-you.
  if (/\d/.test(raw)) return false;
  const words = raw
    .toLowerCase()
    .replace(/[^a-z\s']/g, ' ')
    .replace(/'/g, '')
    .split(/\s+/)
    .filter(Boolean);
  // Emoji (or punctuation) only, e.g. "👍" or "🙏🙏".
  if (words.length === 0) return /\p{Extended_Pictographic}/u.test(raw);
  return words.every((w) => ACK_FILLER.has(w)) && words.some((w) => ACK_CORE.has(w));
}

// Staff, the AI, or an automated message (reminder, payment link): each one
// starts a fresh stretch of things the client might be answering.
function isClinicReply(row) {
  return (row.sender === 'staff' || row.sender === 'ai' || row.sender === 'system') && !row.is_notice;
}

// The client's messages since the clinic's last real reply or automated message (oldest first).
export function unansweredClientRows(rows) {
  let lastClinicIdx = -1;
  rows.forEach((r, i) => {
    if (isClinicReply(r)) lastClinicIdx = i;
  });
  return rows.slice(lastClinicIdx + 1).filter((r) => r.sender === 'client');
}

// A tap-and-hold emoji reaction ("Reacted 👍"), or taking one off.
export function isBareReaction(body) {
  return body === 'Removed a reaction' || /^Reacted /.test(body || '');
}

// A WhatsApp sticker is stored as an image (see the webhook), but always
// as .webp, which a photo from the camera never is.
export function isSticker(row) {
  return row.media_type === 'image' && !row.body && /\.webp(\?|$)/i.test(row.media_url || '');
}

// A client message nobody needs to answer: a thank-you or "ok", a
// reaction, a sticker. A real thread got "Still with our team" four times,
// each after the client only reacted 👍 to a message.
export function needsNoAnswer(row) {
  if (isSticker(row)) return true;
  return !row.media_type && (isAcknowledgementOnly(row.body) || isBareReaction(row.body));
}

// Everything the client has sent since the clinic last replied needs no
// answer (a photo or voice note always counts as needing one).
export function burstIsAcknowledgementOnly(rows) {
  const unanswered = unansweredClientRows(rows);
  return unanswered.length > 0 && unanswered.every(needsNoAnswer);
}

// One automatic notice per wait: once the client has been told someone
// will get back to them, they aren't told again, however many more
// messages they send, until staff or the AI actually reply. It used to
// expire after 15 minutes, and the 5-minute sweep ignored even that, so a
// client writing through the night got the same line every time. The one
// exception is the clinic opening or closing in between: a client told at
// 23:00 that we're closed hears once more, in the morning, that the team
// is on it.
export function noticeCoversWait(rows, now = Date.now()) {
  const period = clinicPeriodKey(now);
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (isClinicReply(row)) return false;
    if (row.is_notice && clinicPeriodKey(new Date(row.created_at).getTime()) === period) return true;
  }
  return false;
}

// One more notice in the same wait, only when the AI says it's a new,
// different question (hand_to_staff's new_question): a real thread was told
// "they'll confirm Mimi's slot" for "On the way", and the client's question
// two hours later (why is he drooling since the operation?) got nothing.
// Never a third, never while staff are in the thread, and not within
// SECOND_NOTICE_GAP_MS of the first: a client sending two questions a minute
// apart ("payment link?", then "and a discount?") got two notices in a row.
export const SECOND_NOTICE_GAP_MS = 20 * 60 * 1000;

export function secondNoticeAllowed(rows, now = Date.now()) {
  if (staffRepliedRecently(rows, now)) return false;
  let notices = 0;
  let lastNoticeAt = null;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (isClinicReply(rows[i])) break;
    if (rows[i].is_notice) {
      notices++;
      if (lastNoticeAt === null) lastNoticeAt = new Date(rows[i].created_at).getTime();
    }
  }
  if (notices !== 1) return false;
  return !(Number.isFinite(lastNoticeAt) && now - lastNoticeAt < SECOND_NOTICE_GAP_MS);
}

// A pet getting worse is never met with silence. The one-notice rules above
// (one per wait, a second only for a new question 20 minutes on, never a
// third) left two clients unanswered at night: "she just vomited again /
// also she's got diarrhea" after midnight (45a75a7a, 1 Nov, two notices
// already that day about a link and a video), and "this is not okay" two
// minutes after a notice about a video (97158128, 31 Oct). So when the AI
// says the latest message is about a pet that's unwell, hurt or getting
// worse, it may send one more short message, unless staff are in the
// thread, or a notice in this wait already told them to call us or about a
// 24-hour vet (the urgent line is said once).
const URGENT_LINE = /24[- ]?hour|call us/i;
// "Call us" only counts as the urgent line when that notice was about the
// pet being unwell. A notice for "can you call me" ("we'll ring you; if it's
// urgent you can also call us") isn't it: in a real thread (review of 24
// Dec, 404348a1) the owner then said the number wasn't working and that her
// cat wouldn't survive until Thursday, and heard nothing for three and a
// half hours. The 24-hour-vet line always counts.
const saidUrgentLine = (body) => /24[- ]?hour/i.test(body) || (URGENT_LINE.test(body) && ILLNESS_ACK.test(body));

// A notice that already answered the pet being unwell. Within
// URGENT_REPEAT_GAP_MS of one, the client's next detail about the same
// illness ("I think he has flu", 30 seconds after "one of my babies refuses
// to eat" got its notice) doesn't need a second notice (review of 12 Nov:
// 282f4eee and 321a91f3 got two in a row). The cases above still get theirs: their
// first notices were about a video and a link, not the pet being ill.
const ILLNESS_ACK = /\b(unwell|not eating|isn'?t eating|refus\w*|not drinking|sick|vomit\w*|diarrh\w*|hurt|pain|worse|fever|flu|limp\w*|bleed\w*|struggling|poorly|swelling|breathing|infect\w*|wound\w*)\b/i;
export const URGENT_REPEAT_GAP_MS = 10 * 60 * 1000;

export function urgentNoticeAllowed(rows, now = Date.now()) {
  if (staffRepliedRecently(rows, now)) return false;
  let latestNotice = null;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (isClinicReply(rows[i])) break;
    if (rows[i].is_notice && saidUrgentLine(rows[i].body || '')) return false;
    if (rows[i].is_notice && !latestNotice) latestNotice = rows[i];
  }
  if (latestNotice && ILLNESS_ACK.test(latestNotice.body || '')) {
    const at = new Date(latestNotice.created_at).getTime();
    if (Number.isFinite(at) && now - at < URGENT_REPEAT_GAP_MS) return false;
  }
  return true;
}

// A client chasing a reply they're still waiting for ("Still waiting for an
// answer", "No one has answered my questions") is never met with silence
// (review of 16 Nov: d2a52ce2 waited 40 minutes after a notice about a
// cat's sedation, 7bde4346 an hour after two notices; neither heard
// anything, as a chase isn't a new question and a third notice was never
// allowed). When the AI says the client is chasing, one more short honest
// message may go out: not while staff are in the thread, not within
// CHASE_GAP_MS of the last notice, and not when this wait already had three.
export const CHASE_GAP_MS = 30 * 60 * 1000;

export function chaseNoticeAllowed(rows, now = Date.now()) {
  if (staffRepliedRecently(rows, now)) return false;
  let notices = 0;
  let lastNoticeAt = null;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (isClinicReply(rows[i])) break;
    if (rows[i].is_notice) {
      notices++;
      if (lastNoticeAt === null) lastNoticeAt = new Date(rows[i].created_at).getTime();
    }
  }
  if (notices < 1 || notices > 2) return false;
  return Number.isFinite(lastNoticeAt) && now - lastNoticeAt >= CHASE_GAP_MS;
}

// A member of staff wrote in the thread this recently: a person is plainly
// there, so "a member of our team will be with you" only reads as if
// nobody is. A real thread had staff answering within minutes while the
// client's in-between messages still got the notice. The thread is still
// flagged for them as before; only the notice is left out.
//
// Only a real conversation counts (review of 5 Nov: three clients waited
// hours, one overnight, behind a staff message that wasn't one):
// - the invoice link sent from the invoice page ("Here is your invoice from
//   Europets Clinic: ...") is a button press, not someone in the thread
//   (a medication question at 18:39, 80 minutes after one, waited until
//   8:30 the next morning);
// - an exchange the client already answered is over once that answer has
//   sat STAFF_EXCHANGE_OVER_MS with no staff reply ("Do you have our app?",
//   "Yes I have it", then a billing question 55 minutes later got nothing
//   for 20 hours).
// The concierge's own "staff in the thread" mode uses the same rule
// (staffRecentlyEngaged in lib/whatsappConcierge.js), so the AI isn't kept
// out of a thread nobody is in.
export const STAFF_ACTIVE_MS = 60 * 60 * 1000;
export const STAFF_EXCHANGE_OVER_MS = 30 * 60 * 1000;

const AUTOMATED_STAFF_SEND = /^Here is your invoice from Europets Clinic:/;

// A staff row that's someone writing, not a one-tap send of a document.
export function isStaffConversation(row) {
  return row?.sender === 'staff' && !AUTOMATED_STAFF_SEND.test((row.body || '').trim());
}

export function staffRepliedRecently(rows, now = Date.now()) {
  let lastStaffIdx = -1;
  rows.forEach((r, i) => {
    if (isStaffConversation(r)) lastStaffIdx = i;
  });
  if (lastStaffIdx < 0) return false;
  const staffAt = new Date(rows[lastStaffIdx].created_at).getTime();
  if (!Number.isFinite(staffAt) || now - staffAt >= STAFF_ACTIVE_MS) return false;
  // The client answered them, and that answer has waited long enough that
  // staff have moved on.
  return !rows.slice(lastStaffIdx + 1).some((r) => {
    if (r.sender !== 'client') return false;
    const at = new Date(r.created_at).getTime();
    return Number.isFinite(at) && now - at >= STAFF_EXCHANGE_OVER_MS;
  });
}

// A decision the AI made while staff were in the thread, other than a
// reply: the message is left for staff. If they don't come back to it, it
// mustn't stay unanswered (review of 19 Nov: 672e793d asked "How much for
// the appointment?" 12 minutes after a staff message and heard nothing for
// days; the MRI question of 15 Nov the same). Such a thread isn't marked
// handled, so the 5-minute sweep looks at it again once staff are no longer
// active (staffRepliedRecently) and the AI answers or hands over then.
export function heldForStaff(result) {
  return Boolean(result && result.action !== 'reply' && result.action !== 'skipped' && result.trace?.staffActive);
}

// What the 5-minute sweep does with a thread nothing marked handled.
// 'done' when everything the client sent since the clinic last replied is
// a thank-you, an ok, an emoji, a reaction or a sticker: nothing waits for
// anyone, so it isn't run again. A real thread (review of 21 Dec, a51960d5):
// staff sent a prescription at 13:37, "Thankyou" at 14:01 was held for
// staff, and 34 minutes later the sweep ran the AI, which sent "You're
// welcome" to a conversation that was over. 'wait' while staff are still
// active (heldForStaff), else 'run'.
export function sweepAction(rows, now = Date.now()) {
  if (burstIsAcknowledgementOnly(rows)) return 'done';
  if (staffRepliedRecently(rows, now)) return 'wait';
  return 'run';
}

// No automatic notice for this message, for either reason above.
export function noticeNotNeeded(rows, now = Date.now()) {
  return noticeCoversWait(rows, now) || staffRepliedRecently(rows, now);
}

// The client is answering one of the clinic's automated messages (an
// appointment reminder, a payment link or receipt): the newest message from
// the clinic side, notices aside, is a 'system' row. That's a new topic,
// so an older handover or staff exchange doesn't cover it. Real cases: a
// thread handed over at 12:22 answered a 17:30 reminder's "Yes 👍🏼, could
// you confirm that please?" with "Still with our team"; "Okay" to a
// reminder got "a member of our team will be with you shortly".
export function replyingToAutomatedMessage(rows) {
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row.sender === 'client' || row.is_notice) continue;
    return row.sender === 'system';
  }
  return false;
}

// The message this run is for (its wa_message_id) followed only by AI
// replies: those went out from an earlier message's run that never saw it
// (it arrived while that reply was being sent), so it's moved after them
// and still gets its answer. A real thread: "Hi", "GA", then "Did u receive
// the payment?" a second before "How can I help you today?" went out; the
// question's own run read the thread as answered and said nothing.
export function unseenMessageLast(rows, waMessageId) {
  if (!waMessageId) return rows;
  const i = rows.findIndex((r) => r.sender === 'client' && r.wa_message_id === waMessageId);
  if (i < 0 || i === rows.length - 1) return rows;
  const after = rows.slice(i + 1);
  if (!after.every((r) => r.sender === 'ai' && !r.is_notice)) return rows;
  return [...rows.slice(0, i), ...after, rows[i]];
}

// The AI handed over and wrote nothing for the client. That's only right
// when this wait already told them someone will get back to them, or staff
// are in the thread (noticeNotNeeded), or the client only said thanks.
// Otherwise a real question is left in silence: a client whose staff
// exchange had ended an hour before asked "tomorrow at what time can I
// bring her in the morning?" and heard nothing for 3 hours 13 minutes
// (review of 31 Dec, c346d016). The concierge then sends the short fixed
// line (fallbackHoldingText) instead.
export function silentHandoverNeedsNotice(rows, now = Date.now()) {
  return !noticeNotNeeded(rows, now) && !burstIsAcknowledgementOnly(rows);
}

// lib/conciergeOwnBooking.js
// A client who answers "Yes she is" and then "Yes" a few seconds apart
// starts two concierge runs (app/api/whatsapp/webhook/route.js). The first
// books the slot and then stays silent because a newer message came in; the
// second tries the same slot, finds it occupied by that very booking, and
// used to tell the client it "has been taken since my last message"
// (concierge reviews of 10 and 14 Dec). Before calling a slot taken, the
// booking tools look at this client's own appointments at that time.
//
// rows: this client's non-cancelled appointments starting at the requested
// time ({ id, patient_id, vet_id }). Returns null when none is theirs.
export function ownBookingAtSlot(rows, { patientId, vetId }) {
  const atSlot = (rows || []).filter((r) => !vetId || r.vet_id === vetId);
  const same = atSlot.find((r) => r.patient_id === patientId);
  if (same) return { samePet: true, appointmentId: same.id };
  const other = atSlot[0];
  if (other) return { samePet: false, appointmentId: other.id, patientId: other.patient_id };
  return null;
}

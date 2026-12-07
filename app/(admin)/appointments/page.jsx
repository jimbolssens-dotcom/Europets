// app/(admin)/appointments/page.jsx
'use client';

import { windLabel } from '@/lib/windForecast';
import { shortDayLabel } from '@/lib/dayProcedureSchedule';
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabaseClient';
import SearchSelect from '@/app/_components/SearchSelect';
import ClientOrPatientSearch from '@/app/_components/ClientOrPatientSearch';
import EditAppointmentModal from '@/app/_components/EditAppointmentModal';
import AppointmentRequestsPanel from '@/app/_components/AppointmentRequestsPanel';
import BookingsPopover from '@/app/_components/BookingsPopover';
import { buildStaffColorMap, colorForAppointment, UNASSIGNED_STAFF_COLOR, INACTIVE_APPOINTMENT_COLOR, GROOMING_COLOR } from '@/lib/staffColors';
import { BOOKING_SOURCE_BADGES } from '@/lib/appointmentBooking';
import PhoneTop from '@/app/_components/PhoneTop';
import { sortScheduleRooms } from '@/lib/scheduleRoomOrder';

const OPEN_HOUR = 8;
const CLOSE_HOUR = 19;
const PIXELS_PER_MINUTE = 2.2;

// The rooms, vets and staff the schedule is laid out with, remembered in
// this browser from the last visit, so the page draws in its final shape
// straight away instead of rebuilding itself as each list arrives. Fresh
// data from the server replaces it a moment later. Per-browser
// convenience only: an empty or blocked storage just means the first
// paint waits for the server, as before.
const LAYOUT_CACHE_KEY = 'europets-appointments-layout-v1';
function readLayoutCache() {
  try {
    const data = JSON.parse(window.localStorage.getItem(LAYOUT_CACHE_KEY) || 'null');
    return data && Array.isArray(data.rooms) ? data : null;
  } catch {
    return null;
  }
}
function writeLayoutCache(data) {
  try {
    window.localStorage.setItem(LAYOUT_CACHE_KEY, JSON.stringify(data));
  } catch {
    // Storage full or blocked: nothing to remember, nothing breaks.
  }
}
const SCHEDULE_HEADER_HEIGHT = 48;
const SNAP_MINUTES = 15;
const SURGERY_INCREMENT_MINUTES = 10;
const TIME_COL_WIDTH = 64;
const ROOM_COL_WIDTH = 130;
const WEEK_DAY_MIN_WIDTH = 132;
const WEEKDAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
// Grooming (migration 208): a time and a length, no vet, in its own room.
const GROOMING_LENGTHS = [30, 45, 60, 90, 120, 180, 240];

function pad(n) { return String(n).padStart(2, '0'); }
function toISODate(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function dateFromISO(iso) { return new Date(`${iso}T00:00:00`); }
function toMonthKey(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
function todayISODate() { return toISODate(new Date()); }
function addDays(date, amount) { const d = new Date(date); d.setDate(d.getDate() + amount); return d; }
function startOfWeek(date) { const d = new Date(date); const day = d.getDay(); d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day)); d.setHours(0, 0, 0, 0); return d; }
function weekDates(date) { const start = startOfWeek(date); return Array.from({ length: 7 }, (_, i) => addDays(start, i)); }
function buildMonthGrid(year, monthIndex) { const first = new Date(year, monthIndex, 1); const start = addDays(first, -((first.getDay() + 6) % 7)); return Array.from({ length: 42 }, (_, i) => addDays(start, i)); }
function formatTime(iso) { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
function formatSlotLabel(time24) { const [h, m] = time24.split(':').map(Number); const d = new Date(); d.setHours(h, m, 0, 0); return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
function minutesSinceOpen(iso) { const d = new Date(iso); return (d.getHours() - OPEN_HOUR) * 60 + d.getMinutes(); }
function timeFromMinutes(minutesFromOpen) { const total = OPEN_HOUR * 60 + minutesFromOpen; return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`; }
function startTimeFromMinutes(dateISO, minutesFromOpen) { return new Date(`${dateISO}T${timeFromMinutes(minutesFromOpen)}:00`).toISOString(); }
function buildHourMarks() { const marks = []; for (let h = OPEN_HOUR; h <= CLOSE_HOUR; h++) marks.push(h); return marks; }
const HOUR_MARKS = buildHourMarks();
function buildQuarterMarks() { const marks = []; const total = (CLOSE_HOUR - OPEN_HOUR) * 60; for (let m = SNAP_MINUTES; m < total; m += SNAP_MINUTES) if (m % 60 !== 0) marks.push(m); return marks; }
const QUARTER_MARKS = buildQuarterMarks();

// Packs a set of time-ranged items (appointments) into side-by-side
// columns so ones whose times actually overlap split the available width
// instead of stacking on top of each other — the same "meeting scheduler"
// column-packing approach calendar apps use. Items are grouped into
// clusters of mutually-overlapping ranges first, so an appointment with
// no real time conflict still gets full width even if it's near a
// crowded slot.
//
// Also returns, per item, how many minutes are actually free below it
// before the next appointment in the list starts (maxMinutes) — a short
// appointment's block still has a readable minimum height (see the 22px
// floor at each call site), but that floor must never be taller than the
// real gap to whatever's chronologically next, or two back-to-back
// 15-minute slots visually bleed into each other even though nothing is
// really double-booked. When the next appointment overlaps this one in
// time, they're already rendered side by side in different columns
// (see above) rather than stacked, so no cap is needed against it.
//
// Returns a Map from item.id -> { col, count, maxMinutes }.
function layoutOverlaps(items) {
  const layout = new Map();
  const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  let cluster = [];
  let clusterEnd = -Infinity;

  function flushCluster() {
    if (cluster.length === 0) return;
    const columnEnds = [];
    for (const item of cluster) {
      let col = columnEnds.findIndex((end) => end <= item.start);
      if (col === -1) { col = columnEnds.length; columnEnds.push(item.end); }
      else columnEnds[col] = item.end;
      item._col = col;
    }
    const count = columnEnds.length;
    for (const item of cluster) layout.set(item.id, { col: item._col, count, maxMinutes: Infinity });
    cluster = [];
  }

  for (const item of sorted) {
    if (cluster.length > 0 && item.start >= clusterEnd) { flushCluster(); clusterEnd = -Infinity; }
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  flushCluster();

  for (let i = 0; i < sorted.length - 1; i++) {
    const item = sorted[i];
    const next = sorted[i + 1];
    if (next.start >= item.end) layout.get(item.id).maxMinutes = next.start - item.start;
  }

  return layout;
}
function playAlertBeep() { try { const Ctx = window.AudioContext || window.webkitAudioContext; const ctx = new Ctx(); const osc = ctx.createOscillator(); const gain = ctx.createGain(); osc.type = 'sine'; osc.frequency.value = 880; gain.gain.setValueAtTime(0.15, ctx.currentTime); gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35); osc.connect(gain); gain.connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime + 0.35); } catch {} }

const emptyForm = { client_id: '', patient_id: '', room_id: '', vet_id: '', type: 'consult', time: '', duration_minutes: '15', reason: '' };

// What the server sends before the page has started in the browser: the
// real layout's own pieces (title row, requests column, an empty week
// grid at its full size, the booking panel), so the very first paint is
// already the final shape and nothing jumps when the schedule fills in.
// An empty schedule box at the week grid's full size: stands in for the
// calendar until the rooms are known, so the layout never changes shape.
function ScheduleGridPlaceholder() {
  return <div className="schedule-wrap" style={{ width: '100%', maxWidth: TIME_COL_WIDTH + 7 * WEEK_DAY_MIN_WIDTH + 2, height: 'calc(100vh - 240px)' }} aria-busy="true" />;
}

function AppointmentsSkeleton() {
  return (
    <div className="appointments-page">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 40, marginBottom: 10 }}>
        <h1 style={{ margin: 0 }}>Appointments</h1>
      </div>
      <div className="schedule-layout">
        <div className="schedule-left-col" />
        <div className="schedule-main">
          <div className="vet-legend" style={{ minHeight: '1.5rem' }} />
          <ScheduleGridPlaceholder />
        </div>
        <div className="booking-panel">
          <div className="card" style={{ minHeight: 480 }}>
            <h2>Book Appointment</h2>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function AppointmentsPage() {
  return <Suspense fallback={<AppointmentsSkeleton />}><AppointmentsPageInner /></Suspense>;
}

function AppointmentsPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const today = new Date();
  const [calendarView, setCalendarView] = useState('week');
  const [monthOpen, setMonthOpen] = useState(false);
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonthIndex, setViewMonthIndex] = useState(today.getMonth());
  const [selectedDate, setSelectedDate] = useState(todayISODate());
  const [appointments, setAppointments] = useState([]);
  // Every currently-open (in_progress) consult, patient_id -> visit —
  // independent of how it was started (this appointment's own Checkin
  // button, a walk-in, or straight from the patient file). A booked
  // appointment whose patient shows up here is really already checked
  // in, even though appointments.status itself only gets flipped by this
  // page's own Checkin flow — see openVisitByPatient below.
  const [openVisits, setOpenVisits] = useState([]);
  // The schedule is drawn as soon as the rooms are known (remembered or
  // fetched); appointments fill in without the layout moving.
  const [roomsKnown, setRoomsKnown] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [sendingReminderId, setSendingReminderId] = useState(null);
  const [reminderError, setReminderError] = useState(null); // { id, message } | null
  const [selectedOwner, setSelectedOwner] = useState(null);
  const [clientPatients, setClientPatients] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [vets, setVets] = useState([]);
  const [staffList, setStaffList] = useState([]); // every active staff member, for the Staff Meeting picker (not just vets)
  const [rosterEntries, setRosterEntries] = useState([]); // this week's staff_roster_entries, for the date header color wash below
  const [rosterTick, setRosterTick] = useState(0);
  const [wind, setWind] = useState({ vet_id: null, days: {} }); // migration 263: windy afternoons at Jebel Ali
  const [form, setForm] = useState(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [hoverSlot, setHoverSlot] = useState(null);
  const [openingConsultId, setOpeningConsultId] = useState(null);
  const [rosterBlock, setRosterBlock] = useState(null);
  const [resolvingRosterBlock, setResolvingRosterBlock] = useState(false);
  const [roomConflictBlock, setRoomConflictBlock] = useState(null);
  const [pickedRoomId, setPickedRoomId] = useState('');
  const pixelsPerMinute = PIXELS_PER_MINUTE;
  const [scheduleError, setScheduleError] = useState(null);
  const [dragSelect, setDragSelect] = useState(null);
  const [dragMove, setDragMove] = useState(null);
  const [dragResize, setDragResize] = useState(null);
  const [editingAppointment, setEditingAppointment] = useState(null);
  const bookingFormRef = useRef(null);
  const pendingClickTimeoutRef = useRef(null);
  const scheduleWrapRef = useRef(null);
  const scheduleHeight = (CLOSE_HOUR - OPEN_HOUR) * 60 * pixelsPerMinute;

  const selectedDateObj = useMemo(() => dateFromISO(selectedDate), [selectedDate]);
  const currentWeek = useMemo(() => weekDates(selectedDateObj), [selectedDateObj]);
  const monthGrid = useMemo(() => buildMonthGrid(viewYear, viewMonthIndex), [viewYear, viewMonthIndex]);
  const monthLabel = new Date(viewYear, viewMonthIndex, 1).toLocaleDateString('en-GB', { month: '2-digit', year: 'numeric' });
  const selectedDateLabel = selectedDateObj.toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: '2-digit' });
  const weekLabel = `${currentWeek[0].toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' })} – ${currentWeek[6].toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })}`;

  const visibleMonthKeys = useMemo(() => {
    const dates = calendarView === 'week' ? currentWeek : [selectedDateObj];
    const keys = new Set(dates.map(toMonthKey));
    keys.add(`${viewYear}-${pad(viewMonthIndex + 1)}`);
    return [...keys];
  }, [calendarView, currentWeek, selectedDateObj, viewYear, viewMonthIndex]);

  // A reload after a booking, a live update or a week change keeps the
  // calendar on screen and swaps the appointments in place, instead of
  // blanking the whole layout behind "Loading..." each time.
  // Only the newest request is applied, so a slow reply for a week already
  // navigated away from can't overwrite the one on screen.
  const loadSeqRef = useRef(0);
  async function loadAppointments() {
    const seq = ++loadSeqRef.current;
    const chunks = await Promise.all(visibleMonthKeys.map((month) => fetch(`/api/appointments?month=${month}`).then((res) => res.json())));
    if (seq !== loadSeqRef.current) return;
    const byId = new Map();
    for (const chunk of chunks) {
      if (!Array.isArray(chunk)) continue;
      for (const appointment of chunk) byId.set(appointment.id, appointment);
    }
    setAppointments([...byId.values()]);
  }

  useEffect(() => { loadAppointments(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [visibleMonthKeys.join('|'), refreshTick]);

  // Which patients currently have an open consult, regardless of which
  // screen started it — lets the list below show an appointment as
  // checked-in (and link straight into that consult) even when it was
  // opened some other way and appointments.status never got flipped.
  useEffect(() => {
    fetch('/api/visits?status=in_progress')
      .then((res) => res.json())
      .then((data) => setOpenVisits(Array.isArray(data) ? data : []));
  }, [refreshTick]);
  const openVisitByPatient = useMemo(() => {
    const map = new Map();
    for (const v of openVisits) if (v.patient_id) map.set(v.patient_id, v);
    return map;
  }, [openVisits]);

  // Before the first paint: lay the schedule out from the remembered rooms
  // and vets (see LAYOUT_CACHE_KEY), so it opens in its final shape.
  useLayoutEffect(() => {
    const cached = readLayoutCache();
    if (!cached) return;
    setRooms(sortScheduleRooms(cached.rooms));
    setVets(cached.vets || []);
    setStaffList(cached.staff || []);
    if (cached.rooms.length) setRoomsKnown(true);
  }, []);

  useEffect(() => {
    Promise.all([
      fetch('/api/rooms').then((res) => res.json()),
      fetch('/api/staff?role=vet').then((res) => res.json()),
      fetch('/api/staff').then((res) => res.json()),
    ]).then(([roomsData, vetsData, staffData]) => {
      const fresh = {
        rooms: Array.isArray(roomsData) ? sortScheduleRooms(roomsData) : [],
        vets: Array.isArray(vetsData) ? vetsData : [],
        staff: Array.isArray(staffData) ? staffData : [],
      };
      setRooms(fresh.rooms);
      setVets(fresh.vets);
      setStaffList(fresh.staff);
      setRoomsKnown(true);
      if (fresh.rooms.length) writeLayoutCache(fresh);
    });
    const channel = supabase.channel('appointments-view-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'appointments' }, () => setRefreshTick((n) => n + 1))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'visits' }, () => setRefreshTick((n) => n + 1))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'staff_roster_entries' }, () => setRosterTick((n) => n + 1))
      .subscribe();
    return () => supabase.removeChannel(channel);
  }, []);

  // The date headers' morning/afternoon color wash (below) needs who's
  // rostered for the visible week — re-fetched whenever the week changes or
  // the roster itself is edited (Staff Roster page, another tab, ...).
  useEffect(() => {
    const start = toISODate(currentWeek[0]);
    const end = toISODate(currentWeek[6]);
    fetch(`/api/staff-roster?start=${start}&end=${end}`)
      .then((res) => res.json())
      .then((data) => setRosterEntries(Array.isArray(data) ? data : []));
  }, [currentWeek, rosterTick]);
  // The wind forecast for the visible week and the selected day (lib/windForecast.js).
  useEffect(() => {
    const days = [...currentWeek.map(toISODate), selectedDate].sort();
    fetch(`/api/wind-forecast?start=${days[0]}&end=${days[days.length - 1]}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (data?.days) setWind({ vet_id: data.vet_id || null, days: data.days }); })
      .catch(() => {});
  }, [currentWeek, selectedDate]);

  const vetColor = useMemo(() => buildStaffColorMap(vets), [vets]);
  // Deactivated vets keep their color/legend entry (past appointments are
  // still theirs to read on the calendar) but drop out of the picker for a
  // brand-new booking.
  const bookableVets = useMemo(() => vets.filter((v) => v.active !== false), [vets]);
  // Any active staff member, not just vets — who a Staff Meeting/Other
  // booking is with.
  const bookableStaff = useMemo(() => staffList.filter((s) => s.active !== false), [staffList]);
  // The dedicated room every Staff Meeting/Other booking auto-lands in
  // (seeded by migration 109) — clinical bookings never offer it as a
  // choice, but it still gets its own column on the day view like any
  // other room, so a meeting is visible on the schedule.
  const staffRoom = useMemo(() => rooms.find((r) => r.type === 'staff'), [rooms]);
  // Same idea for grooming (migration 208): its own column, picked for you.
  const groomingRoom = useMemo(() => rooms.find((r) => r.type === 'grooming'), [rooms]);
  const clinicalRooms = useMemo(() => rooms.filter((r) => r.type !== 'staff' && r.type !== 'grooming'), [rooms]);
  const colorForVetAppt = (vetId, type) => colorForAppointment(vetColor, vetId, type);
  // Per date, which vets' colors to wash across the week view's date
  // header — morning entries tint the top half, afternoon the bottom,
  // split evenly across however many are on. Only vets (not techs/admin/etc
  // also on staff_roster_entries) show up here, matching the existing
  // vet-legend row above the schedule. A non-vet entry, or one for a vet
  // whose own color hasn't loaded yet, is silently skipped rather than
  // falling back to a generic gray, which would just read as "someone
  // unknown is on" instead of quietly doing nothing.
  const rosterColorsByDate = useMemo(() => {
    const map = {};
    for (const entry of rosterEntries) {
      const color = vetColor[entry.staff_id];
      if (!color) continue;
      if (!map[entry.date]) map[entry.date] = { morning: [], afternoon: [] };
      const half = map[entry.date][entry.shift];
      if (half && !half.some((c) => c.fg === color.fg)) half.push(color);
    }
    return map;
  }, [rosterEntries, vetColor]);
  useEffect(() => { if (rosterBlock) playAlertBeep(); }, [rosterBlock]);
  useEffect(() => { setPickedRoomId(''); }, [roomConflictBlock]);
  useEffect(() => () => { if (pendingClickTimeoutRef.current) clearTimeout(pendingClickTimeoutRef.current); }, []);

  const countsByDate = useMemo(() => { const counts = {}; for (const a of appointments) { if (a.status === 'cancelled' || a.status === 'no_show') continue; const d = toISODate(new Date(a.start_time)); counts[d] = (counts[d] || 0) + 1; } return counts; }, [appointments]);
  // Cancelled/no-show appointments stay visible here (grayed out in
  // appointmentBlock/the list table below) rather than disappearing —
  // the slot was booked and that's still useful history — only the
  // month-view badge counts above exclude them, since those represent
  // how busy a day actually is.
  const dayAppointments = useMemo(() => appointments.filter((a) => toISODate(new Date(a.start_time)) === selectedDate), [appointments, selectedDate]);
  // Windy afternoons in view, and how many of the watched vet's appointments fall on them.
  const windVetName = vets.find((v) => v.id === wind.vet_id)?.full_name || '';
  const windyInView = (calendarView === 'week' ? currentWeek.map(toISODate) : [selectedDate]).filter((iso) => wind.days[iso]?.windy);
  const windBanner = wind.vet_id && windyInView.length > 0 ? <div className="wind-banner">💨 Wind forecast at Jebel Ali: {windyInView.map((iso) => { const booked = appointments.filter((a) => a.vet_id === wind.vet_id && toISODate(new Date(a.start_time)) === iso && Number(new Date(a.start_time).toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Dubai' })) >= 12 && a.status !== 'cancelled' && a.status !== 'no_show').length; return <span key={iso} className="wind-banner-day"><strong>{dateFromISO(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</strong> {Math.round(Number(wind.days[iso].max_afternoon_kn))} kn{booked ? ` · ${booked} afternoon booking${booked === 1 ? '' : 's'} with ${windVetName.replace(/^Dr\.?\s*/, 'Dr ')}` : ''}</span>; })}<span className="wind-banner-note">Avoid booking {windVetName || 'this vet'} these afternoons.</span></div> : null;
  const weekAppointmentsByDate = useMemo(() => { const result = {}; for (const d of currentWeek) result[toISODate(d)] = []; for (const a of appointments) { const iso = toISODate(new Date(a.start_time)); if (result[iso]) result[iso].push(a); } return result; }, [appointments, currentWeek]);
  const liveDayAppointments = useMemo(() => { if (!dragMove && !dragResize) return dayAppointments; return dayAppointments.map((a) => { if (dragMove?.appointmentId === a.id) return { ...a, room_id: dragMove.roomId, start_time: startTimeFromMinutes(dragMove.dateISO, dragMove.startMinutes) }; if (dragResize?.appointmentId === a.id) return { ...a, duration_minutes: dragResize.duration }; return a; }); }, [dayAppointments, dragMove, dragResize]);
  // Cross-day dragging in week view moves an appointment out of its
  // origin day column and previews it in whichever column the cursor is
  // over — same idea as liveDayAppointments, just across the day axis
  // instead of the room axis.
  const liveWeekAppointmentsByDate = useMemo(() => {
    if (!dragMove || calendarView !== 'week') return weekAppointmentsByDate;
    const result = {};
    for (const [iso, apps] of Object.entries(weekAppointmentsByDate)) result[iso] = apps.filter((a) => a.id !== dragMove.appointmentId);
    const original = appointments.find((a) => a.id === dragMove.appointmentId);
    if (original && result[dragMove.dateISO]) {
      result[dragMove.dateISO] = [...result[dragMove.dateISO], { ...original, room_id: dragMove.roomId, start_time: startTimeFromMinutes(dragMove.dateISO, dragMove.startMinutes) }];
    }
    return result;
  }, [weekAppointmentsByDate, dragMove, calendarView, appointments]);
  const selectedSlotPreview = useMemo(() => { if (!form.time) return null; const [hour, minute] = form.time.split(':').map(Number); const startMinutes = (hour - OPEN_HOUR) * 60 + minute; const duration = form.type === 'surgery' ? Math.max(SURGERY_INCREMENT_MINUTES, Number(form.duration_minutes) || SURGERY_INCREMENT_MINUTES) : form.type === 'consult' || form.type === 'video' || form.type === 'grooming' ? Math.max(SNAP_MINUTES, Number(form.duration_minutes) || SNAP_MINUTES) : SNAP_MINUTES; return { roomId: form.room_id, startMinutes, duration, date: selectedDate }; }, [form.time, form.room_id, form.type, form.duration_minutes, selectedDate]);

  useEffect(() => { if (!form.client_id) { setClientPatients([]); return; } fetch(`/api/patients?client_id=${form.client_id}`).then((res) => res.json()).then((data) => setClientPatients(Array.isArray(data) ? data : [])); }, [form.client_id]);
  // Booking the calendar slot for a day procedure booked ahead from a
  // consult (DayProcedureStartForm, migration 193): opens on its date as a
  // surgery, and once booked the appointment is linked to that day
  // procedure so checking it in on the day opens the same record.
  const [dayProcedureLink] = useState(() => {
    const dpId = searchParams.get('day_procedure_id');
    return dpId ? { id: dpId, date: searchParams.get('date') } : null;
  });
  useEffect(() => {
    if (!dayProcedureLink) return;
    if (dayProcedureLink.date) { setSelectedDate(dayProcedureLink.date); syncMonthToDate(dateFromISO(dayProcedureLink.date)); setCalendarView('day'); }
    setForm((f) => ({ ...f, type: 'surgery', duration_minutes: '30', reason: searchParams.get('reason') || f.reason }));
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, []);
  useEffect(() => { const clientId = searchParams.get('client_id'); const patientId = searchParams.get('patient_id'); if (!clientId) return; fetch(`/api/clients/${clientId}`).then((res) => res.json()).then((client) => { if (!client || client.error) return; setSelectedOwner({ id: client.id, full_name: client.full_name }); setForm((f) => ({ ...f, client_id: clientId, patient_id: patientId || '' })); bookingFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  function syncMonthToDate(d) { setViewYear(d.getFullYear()); setViewMonthIndex(d.getMonth()); }
  function selectDay(d, switchToDay = false) { setSelectedDate(toISODate(d)); syncMonthToDate(d); if (switchToDay) setCalendarView('day'); }
  function navigate(direction) { selectDay(addDays(selectedDateObj, direction * (calendarView === 'week' ? 7 : 1))); }
  function goToday() { selectDay(new Date()); }
  function goToMonth(delta) { const d = new Date(viewYear, viewMonthIndex + delta, 1); setViewYear(d.getFullYear()); setViewMonthIndex(d.getMonth()); }
  function computeSlot(e) { const rect = e.currentTarget.getBoundingClientRect(); const raw = (e.clientY - rect.top) / pixelsPerMinute; const snapped = Math.round(raw / SNAP_MINUTES) * SNAP_MINUTES; const clamped = Math.max(0, Math.min(snapped, (CLOSE_HOUR - OPEN_HOUR) * 60 - SNAP_MINUTES)); return { minutesFromOpen: clamped, time: timeFromMinutes(clamped) }; }

  function applySlotSelection(roomId, startMinutes, durationMinutes, dateISO = selectedDate) {
    const time = timeFromMinutes(startMinutes);
    const room = rooms.find((r) => r.id === roomId);
    setSelectedDate(dateISO); syncMonthToDate(dateFromISO(dateISO));
    if (room?.type === 'grooming') { const rounded = durationMinutes <= SNAP_MINUTES ? 60 : Math.min(480, Math.max(SNAP_MINUTES, Math.round(durationMinutes / SNAP_MINUTES) * SNAP_MINUTES)); setForm((f) => ({ ...f, time, room_id: roomId, type: 'grooming', vet_id: '', duration_minutes: String(rounded) })); }
    else if (room?.type === 'staff') { const rounded = Math.max(SNAP_MINUTES, Math.round(Math.max(durationMinutes, SNAP_MINUTES) / SNAP_MINUTES) * SNAP_MINUTES); setForm((f) => ({ ...f, time, room_id: roomId, type: 'meeting', duration_minutes: String(rounded) })); }
    else if (durationMinutes <= SNAP_MINUTES) { const type = room?.type === 'surgery' ? 'surgery' : 'consult'; setForm((f) => ({ ...f, time, room_id: roomId || f.room_id, type, duration_minutes: type === 'consult' ? '15' : '10' })); }
    // A longer stretch dragged in a consult room books a longer consult (whole 15-minute steps) rather than turning it into a surgery.
    else if (room && room.type !== 'surgery') { const rounded = Math.min(240, Math.max(SNAP_MINUTES, Math.round(durationMinutes / SNAP_MINUTES) * SNAP_MINUTES)); setForm((f) => ({ ...f, time, room_id: roomId, type: 'consult', duration_minutes: String(rounded) })); }
    else { const rounded = Math.max(SURGERY_INCREMENT_MINUTES, Math.round(durationMinutes / SURGERY_INCREMENT_MINUTES) * SURGERY_INCREMENT_MINUTES); setForm((f) => ({ ...f, time, room_id: roomId || f.room_id, type: 'surgery', duration_minutes: String(rounded) })); }
    if (dayProcedureLink && room?.type !== 'staff' && room?.type !== 'grooming') setForm((f) => ({ ...f, type: 'surgery', duration_minutes: String(Math.max(SURGERY_INCREMENT_MINUTES, Math.ceil((Number(f.duration_minutes) || 30) / SURGERY_INCREMENT_MINUTES) * SURGERY_INCREMENT_MINUTES)) }));
    setError(null); setRosterBlock(null); bookingFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function startDragSelect(e, roomId) {
    if (calendarView !== 'day' || e.button !== 0 || dragMove || dragResize) return;
    const rect = e.currentTarget.getBoundingClientRect(); const { minutesFromOpen } = computeSlot(e); setDragSelect({ roomId, startMinutes: minutesFromOpen, endMinutes: minutesFromOpen }); setHoverSlot(null);
    function onMove(moveEvent) { const raw = (moveEvent.clientY - rect.top) / pixelsPerMinute; const snapped = Math.round(raw / SNAP_MINUTES) * SNAP_MINUTES; const clamped = Math.max(0, Math.min(snapped, (CLOSE_HOUR - OPEN_HOUR) * 60 - SNAP_MINUTES)); setDragSelect((prev) => prev ? { ...prev, endMinutes: clamped } : prev); }
    function onUp() { window.removeEventListener('mousemove', onMove, true); window.removeEventListener('mouseup', onUp, true); setDragSelect((prev) => { if (prev) { const start = Math.min(prev.startMinutes, prev.endMinutes); const end = Math.max(prev.startMinutes, prev.endMinutes) + SNAP_MINUTES; applySlotSelection(prev.roomId, start, end - start); } return null; }); }
    // Capture phase: an appointment block stops mouse events bubbling (so
    // hovering it doesn't light up the grid), which would otherwise hide
    // every move made over a block, e.g. dragging a block's bottom edge up.
    window.addEventListener('mousemove', onMove, true); window.addEventListener('mouseup', onUp, true);
  }
  function hoverGrid(e, roomId, dateISO = selectedDate) { if (dragSelect || dragMove || dragResize) return; const { minutesFromOpen, time } = computeSlot(e); setHoverSlot({ roomId, dateISO, top: minutesFromOpen * pixelsPerMinute, label: formatSlotLabel(time) }); }

  function startMoveAppointment(e, appointment) {
    if (e.button !== 0 || appointment.status === 'cancelled' || appointment.status === 'complete' || appointment.status === 'no_show') return;
    e.stopPropagation(); const trackEl = e.currentTarget.closest('.schedule-room-track'); if (!trackEl) return;
    const originalRoomId = appointment.room_id; const originalDateISO = toISODate(new Date(appointment.start_time)); const originalStartMinutes = minutesSinceOpen(appointment.start_time); const duration = appointment.duration_minutes; const totalMinutes = (CLOSE_HOUR - OPEN_HOUR) * 60; const grabOffsetMinutes = (e.clientY - trackEl.getBoundingClientRect().top) / pixelsPerMinute - originalStartMinutes; const startX = e.clientX; const startY = e.clientY; let moved = false;
    setDragMove({ appointmentId: appointment.id, roomId: originalRoomId, dateISO: originalDateISO, startMinutes: originalStartMinutes }); setHoverSlot(null);
    // Day view drops onto another ROOM column (same day, per-room tracks);
    // week view drops onto another DAY column (same room — there's no room
    // column to drop into there, see renderWeekView's data-date tracks).
    function resolve(clientX, clientY) {
      const el = document.elementFromPoint(clientX, clientY)?.closest('.schedule-room-track');
      const rect = el ? el.getBoundingClientRect() : trackEl.getBoundingClientRect();
      const raw = (clientY - rect.top) / pixelsPerMinute - grabOffsetMinutes;
      const snapped = Math.round(raw / SNAP_MINUTES) * SNAP_MINUTES;
      const startMinutes = Math.max(0, Math.min(snapped, totalMinutes - duration));
      if (calendarView === 'week') return { roomId: originalRoomId, dateISO: el?.dataset.date || originalDateISO, startMinutes };
      // Grooming stays in the Grooming column; only its time moves.
      if (appointment.type === 'grooming') return { roomId: originalRoomId, dateISO: originalDateISO, startMinutes };
      return { roomId: el?.dataset.roomId || originalRoomId, dateISO: originalDateISO, startMinutes };
    }
    function onMove(moveEvent) { if (Math.abs(moveEvent.clientX - startX) > 3 || Math.abs(moveEvent.clientY - startY) > 3) moved = true; setDragMove((prev) => prev ? { ...prev, ...resolve(moveEvent.clientX, moveEvent.clientY) } : prev); }
    function onUp(upEvent) { window.removeEventListener('mousemove', onMove, true); window.removeEventListener('mouseup', onUp, true); setDragMove(null); if (!moved) { if (pendingClickTimeoutRef.current) { clearTimeout(pendingClickTimeoutRef.current); pendingClickTimeoutRef.current = null; } else pendingClickTimeoutRef.current = setTimeout(() => { pendingClickTimeoutRef.current = null; openEditModal(appointment); }, 250); return; } const next = resolve(upEvent.clientX, upEvent.clientY); if (next.roomId === originalRoomId && next.dateISO === originalDateISO && next.startMinutes === originalStartMinutes) return; patchAppointment(appointment.id, { room_id: next.roomId, start_time: startTimeFromMinutes(next.dateISO, next.startMinutes), date: next.dateISO, shift: OPEN_HOUR + Math.floor(next.startMinutes / 60) < 12 ? 'morning' : 'afternoon' }); }
    // Capture phase: an appointment block stops mouse events bubbling (so
    // hovering it doesn't light up the grid), which would otherwise hide
    // every move made over a block, e.g. dragging a block's bottom edge up.
    window.addEventListener('mousemove', onMove, true); window.addEventListener('mouseup', onUp, true);
  }

  function startResizeAppointment(e, appointment) {
    if (calendarView !== 'day' || e.button !== 0) return; e.stopPropagation(); e.preventDefault(); const trackEl = e.currentTarget.closest('.schedule-room-track'); if (!trackEl) return;
    const rect = trackEl.getBoundingClientRect(); const startMinutes = minutesSinceOpen(appointment.start_time); const totalMinutes = (CLOSE_HOUR - OPEN_HOUR) * 60; const originalDuration = appointment.duration_minutes; setDragResize({ appointmentId: appointment.id, duration: originalDuration }); let latestDuration = originalDuration;
    function onMove(moveEvent) { const raw = (moveEvent.clientY - rect.top) / pixelsPerMinute - startMinutes; const step = appointment.type === 'surgery' ? SURGERY_INCREMENT_MINUTES : appointment.type === 'meeting' ? 5 : SNAP_MINUTES; const maxLen = appointment.type === 'consult' || appointment.type === 'video' ? 240 : appointment.type === 'grooming' ? 480 : Infinity; const snapped = Math.round(raw / step) * step; const clamped = Math.max(step, Math.min(snapped, totalMinutes - startMinutes, maxLen)); latestDuration = clamped; setDragResize((prev) => prev ? { ...prev, duration: clamped } : prev); }
    function onUp() { window.removeEventListener('mousemove', onMove, true); window.removeEventListener('mouseup', onUp, true); setDragResize(null); if (latestDuration !== originalDuration) patchAppointment(appointment.id, { duration_minutes: latestDuration, date: selectedDate, shift: startMinutes < (12 - OPEN_HOUR) * 60 ? 'morning' : 'afternoon' }); }
    // Capture phase: an appointment block stops mouse events bubbling (so
    // hovering it doesn't light up the grid), which would otherwise hide
    // every move made over a block, e.g. dragging a block's bottom edge up.
    window.addEventListener('mousemove', onMove, true); window.addEventListener('mouseup', onUp, true);
  }

  async function submitAppointment(payload) { const res = await fetch('/api/appointments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }); const data = await res.json(); if (!res.ok) { if (data.code === 'not_on_roster') setRosterBlock({ message: `${data.vet_name} isn't on the staff roster for that ${data.shift} (${data.date}).`, vetId: data.vet_id, vetName: data.vet_name, date: data.date, shift: data.shift, payload }); else setError(data.error || 'Failed to book appointment'); } else { setRosterBlock(null); setForm({ ...emptyForm, client_id: form.client_id }); setRefreshTick((n) => n + 1); if (dayProcedureLink && data?.id) { await fetch(`/api/hospitalizations/${dayProcedureLink.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appointment_id: data.id }) }); router.push('/day-procedures'); } } return res.ok; }
  async function patchAppointment(appointmentId, body) { const res = await fetch(`/api/appointments/${appointmentId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const data = await res.json().catch(() => null); if (!res.ok) { if (data?.code === 'not_on_roster') { setRosterBlock({ message: `${data.vet_name} isn't on the staff roster for that ${data.shift} (${data.date}).`, vetId: data.vet_id, vetName: data.vet_name, date: data.date, shift: data.shift, payload: { __reschedule: true, appointmentId, body } }); return { ok: false, rosterBlocked: true }; } if (data?.code === 'room_conflict') { setRoomConflictBlock({ appointmentId, message: data.error, retry: data.retry }); return { ok: false, roomConflict: true }; } const message = data?.error || 'Failed to update the appointment'; setScheduleError(message); return { ok: false, rosterBlocked: false, error: message }; } setScheduleError(null); setRosterBlock(null); setRoomConflictBlock(null); setRefreshTick((n) => n + 1); return { ok: true }; }
  async function resolveRoomConflict(newRoomId) { if (!roomConflictBlock || !newRoomId) return; const { appointmentId, retry } = roomConflictBlock; await patchAppointment(appointmentId, { ...retry, room_id: newRoomId }); }
  function openEditModal(appointment) { if (pendingClickTimeoutRef.current) { clearTimeout(pendingClickTimeoutRef.current); pendingClickTimeoutRef.current = null; } setScheduleError(null); setEditingAppointment(appointment); }
  async function handleEditDelete() { const res = await fetch(`/api/appointments/${editingAppointment.id}`, { method: 'DELETE' }); if (!res.ok) { const data = await res.json().catch(() => ({})); return { error: data.error || 'Could not remove this appointment' }; } setEditingAppointment(null); setRefreshTick((n) => n + 1); return {}; }
  async function handleEditSave(body) { const result = await patchAppointment(editingAppointment.id, body); if (result.ok || result.rosterBlocked || result.roomConflict) { setEditingAppointment(null); return {}; } return { error: result.error }; }
  async function addToRosterAndBook() { if (!rosterBlock) return; setResolvingRosterBlock(true); setError(null); try { const res = await fetch('/api/staff-roster', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ staff_id: rosterBlock.vetId, date: rosterBlock.date, shift: rosterBlock.shift }) }); if (!res.ok) { const data = await res.json().catch(() => null); setError(data?.error || 'Failed to add to the staff roster'); return; } const payload = rosterBlock.payload; setRosterBlock(null); if (payload?.__reschedule) await patchAppointment(payload.appointmentId, payload.body); else await submitAppointment(payload); } finally { setResolvingRosterBlock(false); } }
  function rebookWithOtherVet() { setRosterBlock(null); setForm((f) => ({ ...f, vet_id: '' })); }

  async function handleSubmit(e) { e.preventDefault(); if (!form.time || (!form.room_id && form.type !== 'video')) { setError(form.type === 'video' ? 'Pick a date/time on the schedule' : 'Pick a date/time on the schedule and select a room'); return; } if (form.type !== 'meeting' && (!form.client_id || !form.patient_id)) { setError('Select an owner and patient'); return; } if (wind.vet_id && form.vet_id === wind.vet_id && wind.days[selectedDate]?.windy && !window.confirm(`💨 Wind forecast ${Math.round(Number(wind.days[selectedDate].max_afternoon_kn))} kn on ${selectedDateLabel} afternoon at Jebel Ali. ${vets.find((v) => v.id === wind.vet_id)?.full_name || 'This vet'} may not be in. Book anyway?`)) return; setSubmitting(true); setError(null); setRosterBlock(null); const startTime = new Date(`${selectedDate}T${form.time}:00`); await submitAppointment({ patient_id: form.type === 'meeting' ? null : form.patient_id, room_id: form.room_id || null, vet_id: form.type === 'grooming' ? null : form.vet_id || null, type: form.type, start_time: startTime.toISOString(), duration_minutes: Number(form.duration_minutes) || undefined, reason: form.reason, date: selectedDate, shift: startTime.getHours() < 12 ? 'morning' : 'afternoon' }); setSubmitting(false); }
  async function markGroomingDone(a) { await fetch(`/api/appointments/${a.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'complete' }) }); setRefreshTick((n) => n + 1); }
  async function cancelAppointment(id) { await fetch(`/api/appointments/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'cancelled' }) }); setRefreshTick((n) => n + 1); }
  async function deleteAppointment(id) { if (!confirm('Remove this appointment from the schedule completely? This cannot be undone.')) return; const res = await fetch(`/api/appointments/${id}`, { method: 'DELETE' }); if (!res.ok) { const data = await res.json().catch(() => ({})); alert(data.error || 'Could not remove this appointment'); } setRefreshTick((n) => n + 1); }
  // A still-'booked' appointment whose patient already has an open
  // consult (started some other way — the patient file directly, a
  // walk-in, ...) is really already checked in; reflect that here so the
  // list and its Checkin/View Consult button match reality instead of
  // the appointment's own status field, which only this page's Checkin
  // flow ever sets.
  function appointmentOpenVisit(a) {
    if (a.status !== 'booked' || a.type === 'meeting' || a.type === 'surgery' || a.type === 'grooming' || !a.patient_id) return null;
    return openVisitByPatient.get(a.patient_id) || null;
  }
  function appointmentRowStatus(a) { return appointmentOpenVisit(a) ? 'checked_in' : a.status; }
  // Sends from the clinic's own WhatsApp Business number (see
  // /api/appointments/:id/send-reminder and lib/metaWhatsapp.js's
  // sendAppointmentReminder) — used to just open staff's own personal
  // WhatsApp Desktop with a pre-filled message, sent from whatever number
  // that happened to be logged into, not the clinic's integrated one.
  async function sendReminder(a) {
    setSendingReminderId(a.id);
    setReminderError(null);
    const res = await fetch(`/api/appointments/${a.id}/send-reminder`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    setSendingReminderId(null);
    if (!res.ok) {
      setReminderError({ id: a.id, message: data.error || 'Failed to send reminder' });
      return;
    }
    setReminderError(null);
    setRefreshTick((n) => n + 1);
  }
  async function openConsult(appointment) {
    if (openingConsultId) return; setOpeningConsultId(appointment.id);
    try {
      // The patient may already have an open consult that wasn't started
      // from this appointment at all (opened from the patient file, a
      // walk-in, ...) — openVisitByPatient catches that regardless of
      // what appointments.status says, so jump straight in rather than
      // going through the booked/checked_in branches below.
      const knownOpenVisit = appointment.patient_id ? openVisitByPatient.get(appointment.patient_id) : null;
      if (knownOpenVisit) return router.push(`/consults/${knownOpenVisit.id}`);
      if (appointment.status === 'booked') {
        const res = await fetch('/api/visits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appointment_id: appointment.id }) });
        const data = await res.json();
        if (res.status === 409 && data.existingVisitId) { alert('This patient already has an open consult — opening it now.'); return router.push(`/consults/${data.existingVisitId}`); }
        if (res.ok && data.id) return router.push(`/consults/${data.id}`);
      } else if (appointment.status === 'checked_in' || appointment.status === 'complete') {
        const res = await fetch(`/api/visits?appointment_id=${appointment.id}`);
        const data = await res.json();
        let visit = Array.isArray(data) ? data[0] : null;
        // Falls back to the patient's open consult even when this
        // appointment isn't the one it's linked to (or isn't linked to
        // any appointment at all) — same reasoning as the knownOpenVisit
        // check above, kept here too in case openVisits hasn't loaded yet.
        if (!visit?.id && appointment.patient_id) {
          const fallback = await fetch(`/api/visits?patient_id=${appointment.patient_id}&status=in_progress`).then((r) => r.json());
          visit = Array.isArray(fallback) ? fallback[0] : null;
        }
        if (visit?.id) return router.push(`/consults/${visit.id}`);
      }
    } finally { setOpeningConsultId(null); }
  }
  async function openDayProcedure(appointment) { if (openingConsultId) return; setOpeningConsultId(appointment.id); try { if (appointment.status === 'booked') { const res = await fetch('/api/hospitalizations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appointment_id: appointment.id, kind: 'day_procedure' }) }); const data = await res.json(); if (res.ok && data.id) return router.push(`/hospitalization/${data.id}`); } else if (appointment.status === 'checked_in' || appointment.status === 'complete') { const res = await fetch(`/api/hospitalizations?appointment_id=${appointment.id}`); const data = await res.json(); const admission = Array.isArray(data) ? data[0] : null; if (admission?.id) return router.push(`/hospitalization/${admission.id}`); } } finally { setOpeningConsultId(null); } }
  // Grooming has no consult or procedure record to open.
  function openAppointmentRecord(appointment) { if (appointment.type === 'meeting' || appointment.type === 'grooming') return; return appointment.type === 'surgery' ? openDayProcedure(appointment) : openConsult(appointment); }

  function appointmentBlock(a, extraStyle = {}, compact = false) {
    const inactive = a.status === 'cancelled' || a.status === 'no_show';
    const color = inactive ? INACTIVE_APPOINTMENT_COLOR : colorForVetAppt(a.vet_id, a.type); const canMove = a.status !== 'cancelled' && a.status !== 'complete' && a.status !== 'no_show'; const canResize = calendarView === 'day' && canMove; const takenIn = !inactive && (a.status === 'checked_in' || a.status === 'complete' || !!appointmentOpenVisit(a));
    const blockLabel = a.type === 'meeting' ? (a.reason || 'Staff Meeting') : `${a.type === 'grooming' ? '✂️ ' : ''}${a.patients?.name || 'Unlinked'}`;
    const badge = BOOKING_SOURCE_BADGES[a.booking_source];
    // A cancelled/no-show block stays visible (so staff can still see what
    // used to be there) but is otherwise a ghost: pointer-events: none
    // makes clicks, drags, and hover all pass straight through it to
    // whatever's underneath — the room/day track's own slot-selection —
    // instead of the block intercepting them, which used to make a
    // cancelled slot's space permanently unbookable and immovable.
    return <div key={a.id} className={['schedule-block', canMove ? 'schedule-block-draggable' : '', inactive ? 'schedule-block-inactive' : '', takenIn ? 'schedule-block-taken-in' : '', openingConsultId === a.id ? 'schedule-block-opening' : ''].filter(Boolean).join(' ')} style={{ background: color.bg, borderColor: takenIn && a.type === 'surgery' ? 'rgba(0, 0, 0, 0.55)' : color.fg, color: color.fg, overflow: 'hidden', pointerEvents: inactive ? 'none' : undefined, ...extraStyle }} title={`${formatTime(a.start_time)} · ${blockLabel} · ${a.rooms?.name || 'No room'} · ${a.type === 'grooming' ? 'Grooming' : a.staff?.full_name || 'Unassigned vet'}${inactive ? ` · ${a.status === 'no_show' ? 'No-show' : 'Cancelled'}` : ''}${takenIn ? ' · Taken in (consult/day procedure/hospitalisation started)' : ''}`} data-discover={canMove ? 'A single click opens an Edit form (patient, room, vet, time, or mark it no-show/cancelled). A double-click instead opens its consult/day procedure directly. Click and hold, then drag, to reschedule it to a different time (or room/day) — it saves the moment you let go.' : 'Click to open this appointment’s record. This one can’t be dragged since it’s cancelled/complete/no-show.'} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => { e.stopPropagation(); if (pendingClickTimeoutRef.current) clearTimeout(pendingClickTimeoutRef.current); openAppointmentRecord(a); }} onMouseDown={(e) => startMoveAppointment(e, a)} onMouseMove={(e) => e.stopPropagation()} onMouseEnter={() => setHoverSlot(null)}>{badge && <span className="channel-badge">{badge}</span>}<strong>{blockLabel}</strong>{compact ? <><br />{formatTime(a.start_time)}</> : <> {formatTime(a.start_time)} · {a.type} · {a.status}</>}{canResize && <div className="schedule-resize-handle" title="Drag to make it longer or shorter" data-discover="Drag the bottom edge (or the corner grip) up or down to change how long this appointment runs: 15-minute steps for a consult, 10 for a surgery. It saves the moment you let go." onMouseDown={(e) => startResizeAppointment(e, a)}><span className="schedule-resize-grip" aria-hidden="true" /></div>}</div>;
  }
  function renderTimeColumn() { return <div className="schedule-time-col" style={{ flex: `0 0 ${TIME_COL_WIDTH}px` }}><div className="schedule-header schedule-time-header" /><div className="schedule-time-track" style={{ height: scheduleHeight }}>{HOUR_MARKS.map((h) => <div key={h} className="schedule-hour-label" style={{ top: (h - OPEN_HOUR) * 60 * pixelsPerMinute }}>{pad(h)}:00</div>)}</div></div>; }
  function gridLines() { return <>{HOUR_MARKS.map((h) => <div key={`h-${h}`} className="schedule-hour-line" style={{ top: (h - OPEN_HOUR) * 60 * pixelsPerMinute }} />)}{QUARTER_MARKS.map((m) => <div key={`q-${m}`} className="schedule-quarter-line" style={{ top: m * pixelsPerMinute }} />)}</>; }

  function renderDayView() {
    return <div className="schedule-wrap" ref={scheduleWrapRef} style={{ maxWidth: TIME_COL_WIDTH + rooms.length * ROOM_COL_WIDTH + 2 }}>{renderTimeColumn()}{rooms.map((room) => {
      const roomAppointments = liveDayAppointments.filter((a) => a.room_id === room.id);
      const overlapLayout = layoutOverlaps(roomAppointments.map((a) => ({ id: a.id, start: minutesSinceOpen(a.start_time), end: minutesSinceOpen(a.start_time) + a.duration_minutes })));
      return <div key={room.id} className="schedule-room-col"><div className="schedule-header">{room.name}</div><div className="schedule-room-track" data-room-id={room.id} data-discover="Click, or click and drag, an empty stretch of time in this room to start booking an appointment there — fills in the Book Appointment form on the right, doesn't book anything until you press Book." style={{ height: scheduleHeight }} onMouseDown={(e) => startDragSelect(e, room.id)} onMouseMove={(e) => hoverGrid(e, room.id)} onMouseLeave={() => setHoverSlot(null)}>{gridLines()}{hoverSlot?.roomId === room.id && hoverSlot.dateISO === selectedDate && <div className="schedule-hover-slot" style={{ top: hoverSlot.top, height: SNAP_MINUTES * pixelsPerMinute }}><span className="schedule-hover-label">{hoverSlot.label}</span></div>}{dragSelect?.roomId === room.id && <div className="schedule-drag-select" style={{ top: Math.min(dragSelect.startMinutes, dragSelect.endMinutes) * pixelsPerMinute, height: (Math.abs(dragSelect.endMinutes - dragSelect.startMinutes) + SNAP_MINUTES) * pixelsPerMinute }} />}{selectedSlotPreview?.roomId === room.id && !dragSelect && <div className="schedule-drag-select" style={{ top: selectedSlotPreview.startMinutes * pixelsPerMinute, height: Math.max(selectedSlotPreview.duration * pixelsPerMinute, 22), display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.7rem', fontWeight: 700, color: 'var(--pink-dark)' }}>Selected {formatSlotLabel(form.time)}</div>}{roomAppointments.map((a) => { const { col, count, maxMinutes } = overlapLayout.get(a.id) || { col: 0, count: 1, maxMinutes: Infinity }; const colWidth = 100 / count; const naturalHeight = Math.max(a.duration_minutes * pixelsPerMinute, 22); const height = maxMinutes === Infinity ? naturalHeight : Math.min(naturalHeight, maxMinutes * pixelsPerMinute); return appointmentBlock(a, { top: minutesSinceOpen(a.start_time) * pixelsPerMinute, height, left: `calc(${col * colWidth}% + 1px)`, width: `calc(${colWidth}% - 2px)`, right: 'auto', fontSize: count > 1 ? '0.68rem' : undefined, padding: count > 1 ? '2px 3px' : undefined }, count > 1); })}</div></div>;
    })}</div>;
  }

  function renderWeekView() {
    return <div className="schedule-wrap" ref={scheduleWrapRef} style={{ maxWidth: TIME_COL_WIDTH + 7 * WEEK_DAY_MIN_WIDTH + 2 }}>{renderTimeColumn()}{currentWeek.map((day) => { const iso = toISODate(day); const dayApps = liveWeekAppointmentsByDate[iso] || []; const overlapLayout = layoutOverlaps(dayApps.map((a) => ({ id: a.id, start: minutesSinceOpen(a.start_time), end: minutesSinceOpen(a.start_time) + a.duration_minutes }))); const isToday = iso === todayISODate(); const isSelected = iso === selectedDate; return <div key={iso} className="schedule-day-col" style={{ borderLeft: '1px solid #eee' }}><button type="button" onClick={() => selectDay(day, true)} data-discover="Switches to Day view for this date." style={{ width: '100%', height: SCHEDULE_HEADER_HEIGHT, borderRadius: 0, position: 'relative', overflow: 'hidden', background: isToday ? 'var(--pink-tint)' : 'white', color: 'var(--ink)', borderBottom: isSelected ? '3px solid var(--pink)' : '1px solid #ddd', padding: '0.25rem' }}>{rosterColorsByDate[iso] && <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', pointerEvents: 'none' }}>{['morning', 'afternoon'].map((shift) => <div key={shift} style={{ flex: 1, display: 'flex' }}>{rosterColorsByDate[iso][shift].map((c, i) => <div key={i} style={{ flex: 1, background: `${c.fg}2a` }} />)}</div>)}</div>}<div style={{ position: 'relative' }}><div style={{ fontSize: '0.72rem', textTransform: 'uppercase' }}>{day.toLocaleDateString([], { weekday: 'short' })}</div><strong>{day.getDate()}</strong>{windLabel(wind.days[iso]) && <div className="wind-day-badge" title={`Wind forecast at Jebel Ali: ${wind.days[iso].max_afternoon_kn} kn in the afternoon`}>{windLabel(wind.days[iso])}</div>}</div></button><div className="schedule-room-track" data-date={iso} data-discover="Click an empty stretch of time on this day to start booking an appointment there — fills in the Book Appointment form on the right, doesn't book anything until you press Book. Switch to Day view to drag-select a specific duration instead of the default 15 minutes." style={{ height: scheduleHeight, position: 'relative' }} onClick={(e) => { if (e.target.closest('.schedule-block')) return; const { minutesFromOpen } = computeSlot(e); applySlotSelection('', minutesFromOpen, SNAP_MINUTES, iso); }} onMouseMove={(e) => hoverGrid(e, '', iso)} onMouseLeave={() => setHoverSlot(null)}>{gridLines()}{hoverSlot?.dateISO === iso && hoverSlot.roomId === '' && <div className="schedule-hover-slot" style={{ top: hoverSlot.top, height: SNAP_MINUTES * pixelsPerMinute }}><span className="schedule-hover-label">{hoverSlot.label}</span></div>}{selectedSlotPreview?.date === iso && <div className="schedule-drag-select" style={{ top: selectedSlotPreview.startMinutes * pixelsPerMinute, height: Math.max(selectedSlotPreview.duration * pixelsPerMinute, 22), display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.68rem', fontWeight: 700, color: 'var(--pink-dark)', zIndex: 2 }}>Selected {formatSlotLabel(form.time)}</div>}{dayApps.map((a) => { const { col, count, maxMinutes } = overlapLayout.get(a.id) || { col: 0, count: 1, maxMinutes: Infinity }; const width = 100 / count; const naturalHeight = Math.max(a.duration_minutes * pixelsPerMinute, 22); const height = maxMinutes === Infinity ? naturalHeight : Math.min(naturalHeight, maxMinutes * pixelsPerMinute); return appointmentBlock(a, { top: minutesSinceOpen(a.start_time) * pixelsPerMinute, height, left: `calc(${col * width}% + 1px)`, width: `calc(${width}% - 2px)`, right: 'auto', fontSize: count > 1 ? '0.68rem' : '0.74rem', padding: count > 1 ? '2px 3px' : '3px 5px', zIndex: 3 }, true); })}</div></div>; })}</div>;
  }

  return <div className="appointments-page">
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}><h1 style={{ margin: 0 }}>Appointments</h1><div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}><button type="button" className="secondary phone-hide" onClick={() => navigate(-1)} data-discover="Moves the schedule back one week (in Week view) or one day (in Day view).">‹</button><button type="button" className="secondary phone-hide" onClick={goToday} data-discover="Jumps the schedule straight to today.">Today</button><button type="button" className="secondary phone-hide" onClick={() => navigate(1)} data-discover="Moves the schedule forward one week (in Week view) or one day (in Day view).">›</button><PhoneTop><button type="button" className="phone-top-btn" onClick={() => navigate(-1)} aria-label="Back">‹</button><button type="button" className="phone-top-btn phone-top-btn-text" onClick={goToday}>Today</button><button type="button" className="phone-top-btn" onClick={() => navigate(1)} aria-label="Forward">›</button></PhoneTop><strong style={{ minWidth: 180, textAlign: 'center' }}>{calendarView === 'week' ? weekLabel : selectedDateLabel}</strong></div><BookingsPopover refreshTick={refreshTick} vets={vets} vetColor={vetColor} rowStatus={appointmentRowStatus} openVisitFor={appointmentOpenVisit} onOpenRecord={openAppointmentRecord} onRemind={sendReminder} onCancel={cancelAppointment} onDelete={deleteAppointment} openingConsultId={openingConsultId} sendingReminderId={sendingReminderId} reminderError={reminderError} /><div style={{ display: 'flex', gap: 4, background: 'white', border: '1px solid #ddd', borderRadius: 999, padding: 3 }}><button type="button" onClick={() => setMonthOpen(true)} data-discover="Opens a month calendar to jump to a specific date — each day shows how many appointments are booked on it." style={{ background: monthOpen ? 'var(--pink)' : 'transparent', color: monthOpen ? 'white' : 'var(--ink)', padding: '0.4rem 0.9rem' }}>Month</button><button type="button" onClick={() => setCalendarView('week')} data-discover="Switches the schedule to a 7-day week view, one column per day." style={{ background: calendarView === 'week' ? 'var(--pink)' : 'transparent', color: calendarView === 'week' ? 'white' : 'var(--ink)', padding: '0.4rem 0.9rem' }}>Week</button><button type="button" onClick={() => setCalendarView('day')} data-discover="Switches the schedule to a single day view, one column per room — this is the only view where appointments can be dragged to resize." style={{ background: calendarView === 'day' ? 'var(--pink)' : 'transparent', color: calendarView === 'day' ? 'white' : 'var(--ink)', padding: '0.4rem 0.9rem' }}>Day</button></div></div>
    <div className={`schedule-layout ${calendarView === 'day' ? 'day-view' : ''}`}><div className="schedule-left-col"><AppointmentRequestsPanel rooms={rooms} vets={vets} onApproved={() => setRefreshTick((n) => n + 1)} /></div><div className="schedule-main">{scheduleError && <p className="error">{scheduleError}</p>}{windBanner}{vets.length > 0 && <div className="vet-legend">{vets.map((v) => <span key={v.id} className="vet-legend-item"><span className="vet-legend-swatch" style={{ background: colorForVetAppt(v.id, 'consult').bg, borderColor: colorForVetAppt(v.id, 'consult').fg }} title="Consult" /><span className="vet-legend-swatch" style={{ background: colorForVetAppt(v.id, 'surgery').bg, borderColor: colorForVetAppt(v.id, 'surgery').fg }} title="Surgery / Day Procedure" />{v.full_name}</span>)}<span className="vet-legend-item"><span className="vet-legend-swatch" style={{ background: UNASSIGNED_STAFF_COLOR.bg, borderColor: UNASSIGNED_STAFF_COLOR.fg }} />Unassigned</span>{groomingRoom && <span className="vet-legend-item"><span className="vet-legend-swatch" style={{ background: GROOMING_COLOR.bg, borderColor: GROOMING_COLOR.fg }} />✂️ Grooming</span>}<span className="vet-legend-hint">light = Consult · dark = Surgery/Day Procedure</span></div>}{!roomsKnown ? <ScheduleGridPlaceholder /> : rooms.length === 0 ? <p>No rooms set up yet — add one on the <a href="/rooms">Rooms</a> page first.</p> : calendarView === 'week' ? renderWeekView() : renderDayView()}</div><div className="booking-panel"><form className="card" ref={bookingFormRef} onSubmit={handleSubmit}><h2>Book Appointment</h2>{dayProcedureLink && <p className="day-procedure-link-banner">📋 Day procedure{dayProcedureLink.date ? ` on ${shortDayLabel(dayProcedureLink.date)}` : ''}: pick the vet and time. The patient stays in a cage overnight.</p>}{error && <p className="error">{error}</p>}<p>{form.time ? `Booking ${selectedDateLabel} at ${form.time}${form.room_id ? ` in ${rooms.find((r) => r.id === form.room_id)?.name || ''}` : form.type === 'video' ? '' : ' — select a room below'}` : 'Click a time on the schedule to start a booking'}</p>{form.type !== 'meeting' && (selectedOwner ? <p className="booking-owner-picked">Owner: <strong>{selectedOwner.full_name}</strong>{' '}<button type="button" onClick={() => { setSelectedOwner(null); setForm((f) => ({ ...f, client_id: '', patient_id: '' })); }} data-discover="Clears the picked owner/patient so you can search for a different one for this booking.">Change</button></p> : <ClientOrPatientSearch placeholder="Search clients or patients..." onPickClient={(c) => { setSelectedOwner({ id: c.id, full_name: c.full_name }); setForm((f) => ({ ...f, client_id: c.id, patient_id: '' })); }} onPickPatient={(p) => { setSelectedOwner({ id: p.client_id, full_name: p.clients?.full_name || '' }); setForm((f) => ({ ...f, client_id: p.client_id, patient_id: p.id })); }} />)}{form.type !== 'meeting' && <SearchSelect items={clientPatients} value={form.patient_id} onChange={(patient_id) => setForm((f) => ({ ...f, patient_id }))} getLabel={(p) => p.name} getSubLabel={(p) => p.species} placeholder="Select patient..." disabled={!form.client_id} />}<select value={form.type} onChange={(e) => { const nextType = e.target.value; setForm((f) => ({ ...f, type: nextType, duration_minutes: nextType === 'meeting' ? '30' : nextType === 'surgery' ? '10' : nextType === 'grooming' ? '60' : '15', room_id: nextType === 'meeting' ? (staffRoom?.id || '') : nextType === 'grooming' ? (groomingRoom?.id || '') : '', vet_id: nextType === 'grooming' ? '' : f.vet_id })); }}><option value="consult">Consult</option><option value="video">Video Consult</option><option value="surgery">Surgery (10-min increments)</option>{groomingRoom && <option value="grooming">✂️ Grooming (no staff needed)</option>}<option value="meeting">Staff Meeting / Other</option></select>{(form.type === 'consult' || form.type === 'video') && <select value={form.duration_minutes} onChange={(e) => setForm((f) => ({ ...f, duration_minutes: e.target.value }))} aria-label="Consult length" data-discover="How long to block out for this consult. Pick a longer slot when you expect it to take more time; you can also drag the bottom of the appointment on the schedule.">{[15, 30, 45, 60, 90, 120].map((m) => <option key={m} value={String(m)}>{m === 15 ? '15 min (standard)' : `${m} min`}</option>)}{![15, 30, 45, 60, 90, 120].includes(Number(form.duration_minutes)) && <option value={form.duration_minutes}>{form.duration_minutes} min</option>}</select>}{form.type === 'grooming' && <select value={form.duration_minutes} onChange={(e) => setForm((f) => ({ ...f, duration_minutes: e.target.value }))} aria-label="Grooming length">{GROOMING_LENGTHS.map((m) => <option key={m} value={String(m)}>{m < 60 ? `${m} min` : `${m / 60} hour${m === 60 ? '' : 's'}`}</option>)}{!GROOMING_LENGTHS.includes(Number(form.duration_minutes)) && <option value={form.duration_minutes}>{form.duration_minutes} min</option>}</select>}{(form.type === 'surgery' || form.type === 'meeting') && <input type="number" min={form.type === 'meeting' ? 5 : 10} step={form.type === 'meeting' ? 5 : 10} value={form.duration_minutes} onChange={(e) => setForm((f) => ({ ...f, duration_minutes: e.target.value }))} placeholder="Duration (minutes)" />}{form.type === 'meeting' ? <p className="visit-meta">Room: {staffRoom?.name || 'Staff Room'} (automatic)</p> : form.type === 'grooming' ? <p className="visit-meta">✂️ Grooming column, no staff assigned. Whoever is free does it.</p> : form.type === 'video' ? <p className="visit-meta">🎥 No room needed — video consult</p> : <select required value={form.room_id} onChange={(e) => setForm((f) => ({ ...f, room_id: e.target.value }))}><option value="">Select room...</option>{clinicalRooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}{form.type !== 'grooming' && <select value={form.vet_id} onChange={(e) => { setForm((f) => ({ ...f, vet_id: e.target.value })); setRosterBlock(null); }}><option value="">{form.type === 'meeting' ? 'Select staff member (optional)...' : 'Select vet (optional)...'}</option>{(form.type === 'meeting' ? bookableStaff : bookableVets).map((v) => <option key={v.id} value={v.id}>{v.full_name}</option>)}</select>}<input placeholder={form.type === 'meeting' ? 'Meeting note / details' : form.type === 'grooming' ? 'What to do (full groom, bath, nails...)' : 'Reason for visit'} value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} /><button type="submit" disabled={submitting || !form.time || (!form.room_id && form.type !== 'video')} data-discover="Books this appointment onto the schedule at the time/room selected above — the owner and patient get a real, confirmed slot.">{submitting ? 'Booking...' : 'Book'}</button></form></div></div>
    <h2>{selectedDateLabel} — list</h2><div className="appointments-day-list-wrap">{/* A two-line list on a phone (.phone-list); Check in / View is a small pill, Remind smaller, Cancel/Delete small grey links (rarely used). */}<table className="phone-list appt-list"><thead><tr><th>Time</th><th>Type</th><th>Patient</th><th>Client #</th><th>Reason</th><th>Room</th><th>Vet</th><th>Status</th><th></th></tr></thead><tbody>{dayAppointments.length === 0 && <tr><td colSpan={9}>No appointments booked for this day.</td></tr>}{dayAppointments.map((a) => <tr key={a.id} className={a.status === 'cancelled' || a.status === 'no_show' ? 'appointments-row-inactive' : ''}><td className="pl-time">{formatTime(a.start_time)} <span className="appt-dur">({a.duration_minutes}m)</span></td><td className="pl-sub">{a.type}</td><td className="pl-main">{a.type === 'meeting' ? (a.reason || 'Meeting') : (a.patients?.name || (a.patient_id ? '' : '(unlinked)'))}</td><td className={a.clients?.client_number ? 'pl-sub' : 'pl-hide'}>{a.clients?.client_number ? <a href={`/clients/${a.client_id}`} onClick={(e) => e.stopPropagation()}>{a.clients.full_name} (#{a.clients.client_number})</a> : '—'}</td><td className={a.reason && a.type !== 'meeting' ? 'pl-sub' : 'pl-hide'}>{a.reason}</td><td className="pl-sub">{a.rooms?.name}</td><td className={a.staff?.full_name ? 'pl-sub' : 'pl-hide'}>{a.staff?.full_name || '—'}</td><td className="pl-right pl-light">{String(appointmentRowStatus(a) || '').replace(/_/g, ' ')}{appointmentOpenVisit(a) && <span className="visit-meta"> (checked in elsewhere)</span>}</td><td className="pl-actions">{a.type === 'grooming' && (a.status === 'booked' || a.status === 'checked_in') && <button type="button" className="appt-act" onClick={() => markGroomingDone(a)} data-discover="Marks this grooming as done. There's no consult to open for grooming.">✓ Done</button>}{a.status === 'booked' && a.patient_id && a.type !== 'grooming' && !appointmentOpenVisit(a) && <button type="button" className="appt-act" disabled={openingConsultId === a.id} onClick={() => openAppointmentRecord(a)} data-discover="Checks this patient in and opens a real consult (or day procedure/surgery record) for this appointment — this is the start of actually treating them today.">{openingConsultId === a.id ? 'Checking in…' : 'Check in'}</button>}{a.type !== 'grooming' && (a.status === 'checked_in' || a.status === 'complete' || appointmentOpenVisit(a)) && <button type="button" className="appt-act" disabled={openingConsultId === a.id} onClick={() => openAppointmentRecord(a)} data-discover="Opens the consult/day procedure record already started for this appointment.">{openingConsultId === a.id ? 'Opening…' : a.type === 'surgery' ? 'View Day Procedure' : a.type === 'video' ? '🎥 View Video Consult' : 'View Consult'}</button>}{a.status === 'booked' && !appointmentOpenVisit(a) && a.clients?.phone && <button type="button" className="appt-act secondary" disabled={sendingReminderId === a.id} onClick={() => sendReminder(a)} data-discover="Sends this client a real WhatsApp reminder about their upcoming appointment, from the clinic's own WhatsApp Business number.">{sendingReminderId === a.id ? 'Sending…' : '💬 Remind'}</button>}{a.reminder_sent_at && <span className="visit-meta" title="WhatsApp reminder sent">🔔 {formatTime(a.reminder_sent_at)}</span>}{a.status !== 'cancelled' && a.status !== 'complete' && a.status !== 'no_show' && <button type="button" className="rare-link" onClick={() => cancelAppointment(a.id)} data-discover="Marks this appointment cancelled — it stays visible (greyed out) for the record, but frees up its slot on the schedule.">Cancel</button>}{(a.status === 'cancelled' || a.status === 'no_show') && <button type="button" className="rare-link" onClick={() => deleteAppointment(a.id)} data-discover="Permanently removes this cancelled/no-show appointment from the record. This cannot be undone.">Delete</button>}{reminderError?.id === a.id && <span className="error"> {reminderError.message}</span>}</td></tr>)}</tbody></table></div>
    {monthOpen && <div onMouseDown={() => setMonthOpen(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.28)', zIndex: 1000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: '10vh' }}><div onMouseDown={(e) => e.stopPropagation()} style={{ width: 'min(560px, 92vw)', background: 'white', borderRadius: 14, boxShadow: '0 18px 60px rgba(0,0,0,.22)', padding: 18 }}><div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}><button type="button" className="secondary" onClick={() => goToMonth(-1)} data-discover="Shows the previous month's calendar (just for picking a date — doesn't move the schedule itself).">‹</button><strong style={{ fontSize: '1.15rem' }}>{monthLabel}</strong><button type="button" className="secondary" onClick={() => goToMonth(1)} data-discover="Shows the next month's calendar (just for picking a date — doesn't move the schedule itself).">›</button></div><div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6 }}>{WEEKDAY_LETTERS.map((w, i) => <div key={`${w}-${i}`} style={{ textAlign: 'center', fontSize: '.72rem', fontWeight: 700, color: '#777', padding: 4 }}>{w}</div>)}{monthGrid.map((d) => { const iso = toISODate(d); const inMonth = d.getMonth() === viewMonthIndex; const isSelected = iso === selectedDate; const count = countsByDate[iso] || 0; return <button key={iso} type="button" onClick={() => { selectDay(d, true); setMonthOpen(false); }} data-discover="Jumps the schedule to this date in Day view and closes the month picker. The number badge shows how many appointments are already booked that day." style={{ minHeight: 52, borderRadius: 9, background: isSelected ? 'var(--pink)' : inMonth ? 'var(--pink-tint)' : '#f6f6f6', color: isSelected ? 'white' : inMonth ? 'var(--ink)' : '#aaa', border: '1px solid transparent', position: 'relative' }}><span>{d.getDate()}</span>{count > 0 && <span style={{ position: 'absolute', right: 5, bottom: 4, fontSize: '.65rem', background: isSelected ? 'white' : 'var(--pink)', color: isSelected ? 'var(--pink-dark)' : 'white', borderRadius: 999, minWidth: 17, padding: '1px 4px' }}>{count}</span>}</button>; })}</div><div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14 }}><button type="button" className="secondary" onClick={() => { const d = new Date(); syncMonthToDate(d); }} data-discover="Jumps the month picker back to the current month, without changing which date the schedule is showing.">This month</button><button type="button" onClick={() => setMonthOpen(false)} data-discover="Closes the month picker without changing the date.">Close</button></div></div></div>}
    {rosterBlock && <div className="roster-block-backdrop"><div className="roster-block-modal" role="alertdialog" aria-live="assertive"><div className="roster-block-icon">⚠️</div><p className="roster-block-message">{rosterBlock.message}</p>{error && <p className="error">{error}</p>}<div className="roster-block-actions"><button type="button" onClick={addToRosterAndBook} disabled={resolvingRosterBlock} data-discover="Adds this vet to the staff roster for that shift/date, then goes ahead with the booking/reschedule that was blocked.">{resolvingRosterBlock ? 'Adding...' : `✅ Add ${rosterBlock.vetName} & ${rosterBlock.payload?.__reschedule ? 'Move' : 'Book'}`}</button>{rosterBlock.payload?.__reschedule ? <button type="button" className="secondary" onClick={() => setRosterBlock(null)} disabled={resolvingRosterBlock} data-discover="Cancels this reschedule — the appointment stays where it was.">✖️ Cancel</button> : <button type="button" className="secondary" onClick={rebookWithOtherVet} disabled={resolvingRosterBlock} data-discover="Clears the vet you picked so you can choose a different one who is actually on the roster for that shift.">🔄 Rebook with Other Vet</button>}</div></div></div>}
    {roomConflictBlock && <div className="roster-block-backdrop"><div className="roster-block-modal" role="alertdialog" aria-live="assertive"><div className="roster-block-icon">🚪</div><p className="roster-block-message">{roomConflictBlock.message}</p><select value={pickedRoomId} onChange={(e) => setPickedRoomId(e.target.value)}><option value="">Choose a free room...</option>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select><div className="roster-block-actions"><button type="button" onClick={() => resolveRoomConflict(pickedRoomId)} disabled={!pickedRoomId} data-discover="Reschedules this appointment into the free room you picked above, since the one you tried was already taken at that time.">✅ Move to this room</button><button type="button" className="secondary" onClick={() => setRoomConflictBlock(null)} data-discover="Cancels this move — the appointment stays where it was.">✖️ Cancel</button></div></div></div>}
    {editingAppointment && <EditAppointmentModal appointment={editingAppointment} rooms={rooms} vets={vets} staffList={bookableStaff} onClose={() => setEditingAppointment(null)} onSave={handleEditSave} onDelete={handleEditDelete} />}
  </div>;
}

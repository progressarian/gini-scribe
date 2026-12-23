// Rules of the patient app's self-booking that need no database, shared so the
// server (services/patientApp/selfBooking.js) and its unit tests agree.
import { APP_TYPE, appPlacesLeft } from "./slotCapacity.js";

// "Skip the next 7 days": the first bookable day is today + 8, and the window
// then runs 30 days. Short notice stays with the desk, which can see who else
// is waiting; the app fills places far enough ahead to plan a home collection.
export const BOOKING_LEAD_DAYS = 7;
export const BOOKING_WINDOW_DAYS = 30;
export const ATTENDED = ["seen", "completed", "checkedin", "in_visit"];

const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export const bookingWindow = (today) => ({
  from: addDays(today, BOOKING_LEAD_DAYS + 1),
  to: addDays(today, BOOKING_LEAD_DAYS + BOOKING_WINDOW_DAYS),
});

export const datesIn = ({ from, to }) => {
  const dates = [];
  for (let day = from; day <= to; day = addDays(day, 1)) dates.push(day);
  return dates;
};

// The app's places on one day, as the patient sees them: only slots the doctor
// is actually working (not on leave, a holiday, a break or a closed weekend) and
// that have an app number. A place already taken stays in the list with 0 left,
// so the app can show it as booked instead of making it vanish mid-choice.
export const appSlotsOf = (day) =>
  (day?.slots || [])
    .filter((s) => s.available && (s.caps?.[APP_TYPE] ?? 0) > 0)
    .map((s) => ({
      time_slot: s.slot_label,
      start_time: s.start_time,
      end_time: s.end_time,
      places_left: appPlacesLeft(s),
    }));

export function missedReason({ upcoming, latest, lastSeen, today }) {
  if (upcoming) return { eligible: false, reason: "has_upcoming" };
  if (!latest) return { eligible: false, reason: "no_visits" };
  if (!ATTENDED.includes(latest.status)) return { eligible: true, reason: "missed_visit" };
  if (lastSeen?.follow_up_date && lastSeen.follow_up_date < today)
    return { eligible: true, reason: "follow_up_overdue" };
  return { eligible: false, reason: "not_missed" };
}

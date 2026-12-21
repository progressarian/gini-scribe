import api from "../../services/api";
import { fetchFollowUpLoad } from "./useFollowUpLoad";
import { SLOT_REASON } from "../../lib/slotAvailability";
import { isOffDay } from "../../../shared/followUp.js";

export const BOOKING_MONTH_KEY = ["booking-month"];

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const doctorDay = (d) => ({
  count: d.booked,
  total: d.total,
  closed: d.closed ? SLOT_REASON[d.closed] || "Not available" : null,
  full: !d.closed && d.open_slots === 0,
  blocked: !d.closed && d.open_slots === 0,
  note: [
    d.total == null
      ? plural(d.booked, "patient") + " booked"
      : `${d.booked} of ${d.total} places booked`,
    d.open_slots
      ? `${plural(d.open_slots, "slot")} open for this patient`
      : "full for this patient",
    d.untimed ? `${plural(d.untimed, "more booking")} without a time` : null,
  ]
    .filter(Boolean)
    .join(", "),
});

const datesOf = (from, to) => {
  const dates = [];
  for (const at = new Date(`${from}T00:00:00Z`); ; at.setUTCDate(at.getUTCDate() + 1)) {
    const day = at.toISOString().slice(0, 10);
    if (day > to) return dates;
    dates.push(day);
  }
};

async function clinicMonth({ from, to, patientId }) {
  const load = await fetchFollowUpLoad({ from, to, patientId });
  const total = load.limits?.maxPerDay ?? null;
  const dayInfo = datesOf(from, to).map((day) => {
    const count = load.days?.[day] || 0;
    const full = total != null && count >= total;
    return [
      day,
      {
        count,
        total,
        full,
        blocked: false,
        closed: isOffDay(day, load.offWeekdays, load.openDates) ? "Closed" : null,
        note: `${plural(count, "follow-up")} booked in the clinic${total ? ` of ${total}` : ""}`,
      },
    ];
  });
  return {
    heading: "Clinic follow-ups booked",
    caption: total ? "Booked / most allowed per day" : "Booked per day",
    dayInfo: Object.fromEntries(dayInfo),
  };
}

async function doctorMonth({ from, to, doctor, fileNo, visitType }) {
  const { data } = await api.get("/api/availability/month", {
    params: {
      doctor,
      from,
      to,
      ...(fileNo ? { file_no: fileNo } : {}),
      ...(visitType ? { visit_type: visitType } : {}),
    },
  });
  if (!data.resolved) return null;
  return {
    heading: doctor,
    caption: "Booked / total places per day",
    dayInfo: Object.fromEntries(
      Object.entries(data.days).map(([day, info]) => [day, doctorDay(info)]),
    ),
  };
}

export const bookingMonthQuery = ({ from, to, doctor, fileNo, patientId, visitType }) => ({
  queryKey: [
    ...BOOKING_MONTH_KEY,
    from,
    to,
    doctor || "",
    fileNo || "",
    patientId || "",
    visitType || "",
  ],
  queryFn: async () =>
    (doctor && (await doctorMonth({ from, to, doctor, fileNo, visitType }))) ||
    clinicMonth({ from, to, patientId }),
  staleTime: 20_000,
});

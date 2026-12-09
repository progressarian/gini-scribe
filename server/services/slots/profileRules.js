import { SUNDAY } from "../../../shared/slotTemplates.js";
import { skipOffDays } from "../../../shared/followUp.js";

export const DEFAULT_OFF_WEEKDAYS = [SUNDAY];

export const toMin = (t) => {
  if (!t) return null;
  const [h, m] = String(t).split(":").map(Number);
  return h * 60 + m;
};

export const inWindowMin = (start, end, m, inclusiveEnd = false) => {
  if (start == null || end == null || m == null) return true;
  let s = start,
    e = end,
    t = m;
  if (e <= s) e += 1440;
  if (t < s) t += 1440;
  return inclusiveEnd ? t >= s && t <= e : t >= s && t < e;
};

export const inWorkingHours = (p, sStart) =>
  inWindowMin(toMin(p.workStart), toMin(p.workEnd), toMin(sStart));

export const inLunch = (p, sStart) =>
  !!(
    p.lunchStart &&
    p.lunchEnd &&
    inWindowMin(toMin(p.lunchStart), toMin(p.lunchEnd), toMin(sStart))
  );

export const profileFromRow = (row) => {
  const p = row || {};
  return {
    offWeekdays: [...new Set([...(p.off_weekdays ?? []).map(Number), ...DEFAULT_OFF_WEEKDAYS])],
    workStart: p.work_start ?? null,
    workEnd: p.work_end ?? null,
    lunchStart: p.lunch_start ?? null,
    lunchEnd: p.lunch_end ?? null,
  };
};

export const profileSlotState = (profile, weekday, slotStart) => {
  if (profile.offWeekdays.includes(weekday)) return "day_off";
  if (!inWorkingHours(profile, slotStart)) return "not_working";
  if (inLunch(profile, slotStart)) return "break";
  return null;
};

const offDaysFrom = (row) => ({
  offWeekdays: (row?.off || [SUNDAY]).map(Number),
  openDates: (row?.open || []).map(String),
});

export async function offDaysFor({ doctorId = null, doctorName = null } = {}, db) {
  if (!doctorId && !doctorName) return offDaysFrom(null);
  const { rows } = await db.query(
    `SELECT doctor_off_weekdays($1::int, $2::text) AS off,
            doctor_open_dates($1::int, $2::text)::text[] AS open`,
    [doctorId || null, doctorName || null],
  );
  return offDaysFrom(rows[0]);
}

export async function skipOffDaysForVisit(date, visitId, db) {
  const { offWeekdays, openDates } = await offDaysForVisit(visitId, db);
  return skipOffDays(date, offWeekdays, openDates);
}

export async function offDaysForVisit(visitId, db) {
  if (!visitId) return offDaysFrom(null);
  const { rows } = await db.query(
    `SELECT doctor_off_weekdays(x.id, x.name) AS off,
            doctor_open_dates(x.id, x.name)::text[] AS open
       FROM giniflow_visits v
       LEFT JOIN doctors d ON d.id = v.assigned_doctor_id
       LEFT JOIN appointments a ON a.id = v.appointment_id
       CROSS JOIN LATERAL (
         SELECT COALESCE(v.assigned_doctor_id, a.doctor_id) AS id,
                COALESCE(d.name, a.doctor_name) AS name
       ) x
      WHERE v.id = $1`,
    [visitId],
  );
  return offDaysFrom(rows[0]);
}

export const DEFAULT_OFF_WEEKDAYS = [];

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
    offWeekdays: p.off_weekdays ?? DEFAULT_OFF_WEEKDAYS,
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

export async function offWeekdaysFor({ doctorId = null, doctorName = null } = {}, db) {
  if (!doctorId && !doctorName) return [];
  const { rows } = await db.query("SELECT doctor_off_weekdays($1::int, $2::text) AS off", [
    doctorId || null,
    doctorName || null,
  ]);
  return (rows[0]?.off || []).map(Number);
}

export async function offWeekdaysForVisit(visitId, db) {
  if (!visitId) return [];
  const { rows } = await db.query(
    `SELECT doctor_off_weekdays(
              COALESCE(v.assigned_doctor_id, a.doctor_id),
              COALESCE(d.name, a.doctor_name)
            ) AS off
       FROM giniflow_visits v
       LEFT JOIN doctors d ON d.id = v.assigned_doctor_id
       LEFT JOIN appointments a ON a.id = v.appointment_id
      WHERE v.id = $1`,
    [visitId],
  );
  return (rows[0]?.off || []).map(Number);
}

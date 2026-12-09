import { test, expect } from "@playwright/test";
import { apiAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { buildPatient } from "../helpers/builders.mjs";

const { skipOffDays, effectiveFollowUpDate, followUpDueDate, weekdayFollowUpDate, isOffDay } =
  await import("../../shared/followUp.js");

const SUNDAY = "2026-10-18";
const MONDAY = "2026-10-19";
const SUNDAY_OFF = [0];
const SUNDAY_OFF_DOCTOR = { id: 9101, name: "Dr E2E Banshali" };
const SUNDAY_DOCTOR = "Dr E2E Rahul";

test.describe("G23 Sunday is open, except for a doctor who is off on Sunday", () => {
  let patient;
  let savedProfile;

  test.beforeAll(async () => {
    patient = await buildPatient();
    savedProfile = await one(`SELECT off_weekdays FROM doctor_profile WHERE doctor_id = $1`, [
      SUNDAY_OFF_DOCTOR.id,
    ]).catch(() => null);
    await query(
      `INSERT INTO doctor_profile (doctor_id, off_weekdays) VALUES ($1, '{0}')
       ON CONFLICT (doctor_id) DO UPDATE SET off_weekdays = '{0}'`,
      [SUNDAY_OFF_DOCTOR.id],
    );
  });

  test.afterAll(async () => {
    await query(
      `DELETE FROM appointment_change_log WHERE appointment_id IN
         (SELECT id FROM appointments WHERE patient_id = $1)`,
      [patient.id],
    );
    await query(`DELETE FROM appointments WHERE patient_id = $1`, [patient.id]);
    await query(`DELETE FROM patients WHERE id = $1`, [patient.id]);
    if (savedProfile) {
      await query(`UPDATE doctor_profile SET off_weekdays = $2 WHERE doctor_id = $1`, [
        SUNDAY_OFF_DOCTOR.id,
        savedProfile.off_weekdays,
      ]);
    } else {
      await query(`DELETE FROM doctor_profile WHERE doctor_id = $1`, [SUNDAY_OFF_DOCTOR.id]);
    }
  });

  test("1. a Sunday stays a Sunday unless the doctor is off that day", () => {
    expect(skipOffDays(SUNDAY)).toBe(SUNDAY);
    expect(skipOffDays(SUNDAY, SUNDAY_OFF)).toBe(MONDAY);
    expect(skipOffDays(MONDAY, SUNDAY_OFF)).toBe(MONDAY);
    expect(skipOffDays("", SUNDAY_OFF)).toBe("");
    expect(isOffDay(SUNDAY)).toBe(false);
    expect(isOffDay(SUNDAY, SUNDAY_OFF)).toBe(true);
  });

  test("2. every way a follow-up is read keeps Sunday, or moves it for a Sunday-off doctor", () => {
    expect(effectiveFollowUpDate({ follow_up_date: SUNDAY })).toBe(SUNDAY);
    expect(effectiveFollowUpDate({ follow_up_date: SUNDAY }, SUNDAY_OFF)).toBe(MONDAY);
    expect(effectiveFollowUpDate({ healthray_follow_up: { date: SUNDAY } }, SUNDAY_OFF)).toBe(
      MONDAY,
    );
    expect(followUpDueDate("2026-10-11", "1 week")).toBe(SUNDAY);
    expect(followUpDueDate("2026-10-11", "1 week", SUNDAY_OFF)).toBe(MONDAY);
    expect(weekdayFollowUpDate("2026-10-16", "follow up on Sunday")).toBe(SUNDAY);
    expect(weekdayFollowUpDate("2026-10-16", "follow up on Sunday", SUNDAY_OFF)).toBe(MONDAY);
  });

  test("3. the stored follow-up date follows the appointment's doctor", async () => {
    const stamp = (doctorName) =>
      one(
        `INSERT INTO appointments (patient_id, file_no, patient_name, phone, doctor_name, time_slot,
                                   status, visit_type, appointment_date, follow_up_date)
         VALUES ($1, $2, $3, $4, $5, '10:00', 'completed', 'Follow-Up', '2026-10-11', $6)
         RETURNING own_follow_up_date::text AS own`,
        [patient.id, patient.file_no, patient.name, patient.phone, doctorName, SUNDAY],
      );
    expect((await stamp(SUNDAY_OFF_DOCTOR.name)).own).toBe(MONDAY);
    expect((await stamp("DR. E2E BANSHALI")).own).toBe(MONDAY);
    expect((await stamp(SUNDAY_DOCTOR)).own).toBe(SUNDAY);
  });

  test("4. a Sunday preferred date is refused only for the Sunday-off doctor", async () => {
    const book = async (doctorName) =>
      (
        await one(
          `INSERT INTO appointments (patient_id, file_no, patient_name, phone, doctor_name, time_slot,
                                     status, visit_type, appointment_date)
           VALUES ($1, $2, $3, $4, $5, '10:00', 'scheduled', 'Follow-Up',
                   (NOW() AT TIME ZONE 'Asia/Kolkata')::date + 1)
           RETURNING id`,
          [patient.id, patient.file_no, patient.name, patient.phone, doctorName],
        )
      ).id;
    const api = await apiAs("admin");
    const offId = await book(SUNDAY_OFF_DOCTOR.name);
    const refused = await api.patch(`/api/ghm-appointments/${offId}`, {
      data: { preferred_date: "2026-12-06" },
    });
    expect(refused.status()).toBe(400);
    expect((await refused.json()).error).toMatch(/does not see patients on Sunday/);
    const monday = await api.patch(`/api/ghm-appointments/${offId}`, {
      data: { preferred_date: "2026-12-07" },
    });
    expect(monday.status()).toBe(200);

    const openId = await book(SUNDAY_DOCTOR);
    const sunday = await api.patch(`/api/ghm-appointments/${openId}`, {
      data: { preferred_date: "2026-12-06" },
    });
    expect(sunday.status()).toBe(200);
  });
});

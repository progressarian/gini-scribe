import { test, expect } from "@playwright/test";
import { apiAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { buildPatient } from "../helpers/builders.mjs";

const istDay = async (offset) =>
  (
    await one(
      `SELECT skip_sunday((NOW() AT TIME ZONE 'Asia/Kolkata')::date + $1::int)::text AS d`,
      [offset],
    )
  ).d;

test.describe("G33 a new preferred date on an upcoming booking moves the appointment", () => {
  const patients = [];
  let api;

  const freshPatient = async () => {
    const p = await buildPatient();
    patients.push(p);
    return p;
  };

  const book = async (patient, day, status = "scheduled") =>
    one(
      `INSERT INTO appointments
         (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, time_slot,
          status, visit_type, booking_status)
       VALUES ($1, $2, $3, $4, 'Dr E2E Banshali', $5, '10 AM to 11 AM', $6, 'New Patient',
               'booked')
       RETURNING id`,
      [patient.id, patient.file_no, patient.name, patient.phone, day, status],
    );

  const floorVisit = async (patient, day, appointmentId, status = "booked") =>
    one(
      `INSERT INTO giniflow_visits (patient_id, visit_date, appointment_id, current_status)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [patient.id, day, appointmentId, status],
    );

  test.beforeAll(async () => {
    api = await apiAs("admin");
  });

  test.afterAll(async () => {
    for (const p of patients) {
      await query(`DELETE FROM app_date_requests WHERE patient_id = $1`, [p.id]);
      await query(
        `DELETE FROM giniflow_visit_events WHERE visit_id IN
           (SELECT id FROM giniflow_visits WHERE patient_id = $1)`,
        [p.id],
      );
      await query(`DELETE FROM giniflow_visits WHERE patient_id = $1`, [p.id]);
      await query(
        `DELETE FROM appointment_change_log WHERE appointment_id IN
           (SELECT id FROM appointments WHERE patient_id = $1)`,
        [p.id],
      );
      await query(`DELETE FROM appointments WHERE patient_id = $1`, [p.id]);
      await query(`DELETE FROM patients WHERE id = $1`, [p.id]);
    }
    await api.dispose();
  });

  test("1. the booking moves to the preferred date, keeps its slot and is logged", async () => {
    const patient = await freshPatient();
    const today = await istDay(0);
    const target = await istDay(7);
    const { id } = await book(patient, today);
    const visit = await floorVisit(patient, today, id);

    const res = await api.patch(`/api/ghm-appointments/${id}`, {
      data: { preferred_date: target },
    });
    expect(res.ok()).toBeTruthy();

    const saved = await one(
      `SELECT appointment_date::text AS date, preferred_date::text AS preferred, time_slot,
              booking_status, whatsapp_message
         FROM appointments WHERE id = $1`,
      [id],
    );
    expect(saved).toMatchObject({
      date: target,
      preferred: target,
      time_slot: "10 AM to 11 AM",
      booking_status: "booked",
    });
    expect(saved.whatsapp_message).toContain(target);

    const logged = await one(
      `SELECT old_value, new_value FROM appointment_change_log
        WHERE appointment_id = $1 AND field = 'appointment_date' ORDER BY id DESC LIMIT 1`,
      [id],
    );
    expect(logged).toEqual({ old_value: today, new_value: target });

    const floor = await one(
      `SELECT current_status, appointment_id FROM giniflow_visits WHERE id = $1`,
      [visit.id],
    );
    expect(floor).toEqual({ current_status: "cancelled", appointment_id: null });
  });

  test("2. a preferred time slot sent with the date moves the slot too", async () => {
    const patient = await freshPatient();
    const { id } = await book(patient, await istDay(1));
    const target = await istDay(9);
    const res = await api.patch(`/api/ghm-appointments/${id}`, {
      data: { preferred_date: target, preferred_time_slot: "12 PM to 1 PM" },
    });
    expect(res.ok()).toBeTruthy();
    expect(
      await one(
        `SELECT appointment_date::text AS date, time_slot, reporting_time_slot
           FROM appointments WHERE id = $1`,
        [id],
      ),
    ).toEqual({ date: target, time_slot: "12 PM to 1 PM", reporting_time_slot: "2 PM to 3 PM" });
  });

  test("3. a patient already on the floor keeps today's booking", async () => {
    const patient = await freshPatient();
    const today = await istDay(0);
    const { id } = await book(patient, today);
    const visit = await floorVisit(patient, today, id, "vitals_done");
    const res = await api.patch(`/api/ghm-appointments/${id}`, {
      data: { preferred_date: await istDay(7) },
    });
    expect(res.ok()).toBeTruthy();
    expect(
      (await one(`SELECT appointment_date::text AS date FROM appointments WHERE id = $1`, [id]))
        .date,
    ).toBe(today);
    expect(
      (await one(`SELECT current_status FROM giniflow_visits WHERE id = $1`, [visit.id]))
        .current_status,
    ).toBe("vitals_done");
  });

  test("4. a completed past visit keeps its date; the preferred date is the next plan", async () => {
    const patient = await freshPatient();
    const past = await istDay(-5);
    const { id } = await book(patient, past, "completed");
    await api.patch(`/api/ghm-appointments/${id}`, {
      data: { preferred_date: await istDay(7) },
    });
    expect(
      (await one(`SELECT appointment_date::text AS date FROM appointments WHERE id = $1`, [id]))
        .date,
    ).toBe(past);
  });

  test("5. approving the app's change-date request moves the appointment", async () => {
    const patient = await freshPatient();
    const from = await istDay(2);
    const target = await istDay(12);
    const { id } = await book(patient, from);
    const request = await one(
      `INSERT INTO app_date_requests (patient_id, kind, appointment_id, from_date, requested_date)
       VALUES ($1, 'visit', $2, $3, $4) RETURNING id`,
      [patient.id, id, from, target],
    );
    const res = await api.post(`/api/date-requests/${request.id}/approve`);
    expect(res.ok()).toBeTruthy();
    expect(
      await one(
        `SELECT appointment_date::text AS date, preferred_date::text AS preferred
           FROM appointments WHERE id = $1`,
        [id],
      ),
    ).toEqual({ date: target, preferred: target });
    expect(
      (await one(`SELECT status FROM app_date_requests WHERE id = $1`, [request.id])).status,
    ).toBe("approved");
  });
});

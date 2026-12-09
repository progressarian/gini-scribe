import { test, expect } from "@playwright/test";
import { apiAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { buildPatient } from "../helpers/builders.mjs";

const SLOT = "12:30 PM to 1 PM";

async function appointment(patient, { slot = SLOT, callStatus = null, callDaysAgo = 0 } = {}) {
  return one(
    `INSERT INTO appointments
       (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, time_slot,
        status, visit_type, call_status, call_date)
     VALUES ($1, $2, $3, $4, 'Dr E2E Banshali',
             (NOW() AT TIME ZONE 'Asia/Kolkata')::date + 1, $5, 'scheduled', 'Follow-Up',
             $6, CASE WHEN $6::text IS NULL THEN NULL
                      ELSE (NOW() AT TIME ZONE 'Asia/Kolkata')::date - $7::int END)
     RETURNING id`,
    [patient.id, patient.file_no, patient.name, patient.phone, slot, callStatus, callDaysAgo],
  );
}

const callOf = (id) =>
  one(
    `SELECT call_status, call_date::text AS call_date, call_made_by, booking_status
       FROM appointments WHERE id = $1`,
    [id],
  );

const today = async () =>
  (await one(`SELECT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date)::text AS d`)).d;

test.describe("G23 call status is filled when a booking is confirmed or a call ends", () => {
  const patients = [];
  let admin;

  const patient = async () => {
    const p = await buildPatient();
    patients.push(p);
    return p;
  };

  test.beforeAll(async () => {
    admin = await apiAs("admin");
  });

  test.afterAll(async () => {
    const ids = patients.map((p) => p.id);
    await query(
      `DELETE FROM call_claim_sessions WHERE appointment_id IN
         (SELECT id FROM appointments WHERE patient_id = ANY($1::int[]))`,
      [ids],
    );
    await query(
      `DELETE FROM call_attempts WHERE appointment_id IN
         (SELECT id FROM appointments WHERE patient_id = ANY($1::int[]))`,
      [ids],
    );
    await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
    await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
  });

  test("1. marking a not-called patient Booked sets Called / Spoke for today", async () => {
    const appt = await appointment(await patient());
    const res = await admin.patch(`/api/ghm-appointments/${appt.id}`, {
      data: { booking_status: "booked" },
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.call_status).toBe("called");
    const row = await callOf(appt.id);
    expect(row).toMatchObject({ booking_status: "booked", call_status: "called" });
    expect(row.call_date).toBe(await today());
    expect(row.call_made_by).toBeTruthy();
  });

  test("2. an open status from today (Not Picked Up) also becomes Called / Spoke", async () => {
    const appt = await appointment(await patient(), { callStatus: "not_picked" });
    await admin.patch(`/api/ghm-appointments/${appt.id}`, { data: { booking_status: "booked" } });
    expect((await callOf(appt.id)).call_status).toBe("called");
  });

  test("3. yesterday's status counts as not called today", async () => {
    const appt = await appointment(await patient(), { callStatus: "rescheduled", callDaysAgo: 1 });
    await admin.patch(`/api/ghm-appointments/${appt.id}`, { data: { booking_status: "booked" } });
    const row = await callOf(appt.id);
    expect(row.call_status).toBe("called");
    expect(row.call_date).toBe(await today());
  });

  test("4. a closed status set today is left alone", async () => {
    const appt = await appointment(await patient(), { callStatus: "rescheduled" });
    await admin.patch(`/api/ghm-appointments/${appt.id}`, { data: { booking_status: "booked" } });
    expect((await callOf(appt.id)).call_status).toBe("rescheduled");
  });

  test("5. a booking refused for having no slot does not touch the call status", async () => {
    const appt = await appointment(await patient(), { slot: null });
    const res = await admin.patch(`/api/ghm-appointments/${appt.id}`, {
      data: { booking_status: "booked" },
    });
    expect(res.status()).toBe(400);
    const row = await callOf(appt.id);
    expect(row.call_status ?? "pending").toBe("pending");
    expect(row.booking_status).not.toBe("booked");
  });

  test("6. picking a time slot that books the patient also sets Called / Spoke", async () => {
    const appt = await appointment(await patient(), { slot: null });
    const res = await admin.patch(`/api/ghm-appointments/${appt.id}`, {
      data: { time_slot: SLOT },
    });
    expect(res.status()).toBe(200);
    expect(await callOf(appt.id)).toMatchObject({
      booking_status: "booked",
      call_status: "called",
    });
  });

  test("7. a call ended without a status is listed until a status is logged", async () => {
    const p = await patient();
    const appt = await appointment(p);
    const unlogged = async () =>
      (await (await admin.get("/api/call-sessions/unlogged")).json()).map((c) => c.appointment_id);

    expect((await admin.post(`/api/ghm-appointments/${appt.id}/calling`)).status()).toBe(200);
    expect(await unlogged()).not.toContain(appt.id);

    expect((await admin.delete(`/api/ghm-appointments/${appt.id}/calling`)).status()).toBe(200);
    const listed = await (await admin.get("/api/call-sessions/unlogged")).json();
    const mine = listed.find((c) => c.appointment_id === appt.id);
    expect(mine).toMatchObject({ patient_name: p.name, file_no: p.file_no });
    expect(mine.ended_at).toBeTruthy();

    const logged = await admin.post("/api/call-attempts", {
      data: { appointment_id: appt.id, outcome: "not_picked" },
    });
    expect(logged.status()).toBe(201);
    expect(await unlogged()).not.toContain(appt.id);
  });

  test("8. a lapsed claim is closed and listed too", async () => {
    const appt = await appointment(await patient());
    expect((await admin.post(`/api/ghm-appointments/${appt.id}/calling`)).status()).toBe(200);
    await query(
      `UPDATE appointments SET calling_since = NOW() - INTERVAL '11 minutes' WHERE id = $1`,
      [appt.id],
    );
    const listed = await (await admin.get("/api/call-sessions/unlogged")).json();
    expect(listed.map((c) => c.appointment_id)).toContain(appt.id);
    const flag = await one(`SELECT calling_since FROM appointments WHERE id = $1`, [appt.id]);
    expect(flag.calling_since).toBeNull();
  });

  test("9. booking the patient after the call clears it from the list", async () => {
    const appt = await appointment(await patient());
    await admin.post(`/api/ghm-appointments/${appt.id}/calling`);
    await admin.delete(`/api/ghm-appointments/${appt.id}/calling`);
    await admin.patch(`/api/ghm-appointments/${appt.id}`, { data: { booking_status: "booked" } });
    const listed = await (await admin.get("/api/call-sessions/unlogged")).json();
    expect(listed.map((c) => c.appointment_id)).not.toContain(appt.id);
  });
});

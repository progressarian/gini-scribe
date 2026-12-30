import { test, expect } from "@playwright/test";
import { apiAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { buildPatient } from "../helpers/builders.mjs";

async function appointmentToday(patient, callStatus = null, status = "scheduled") {
  return one(
    `INSERT INTO appointments
       (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, time_slot,
        status, visit_type, call_status, call_date)
     VALUES ($1, $2, $3, $4, 'Dr E2E Banshali',
             (NOW() AT TIME ZONE 'Asia/Kolkata')::date, '12:30 PM to 1 PM', $6,
             'Follow-Up', $5, CASE WHEN $5::text IS NULL THEN NULL
                                   ELSE (NOW() AT TIME ZONE 'Asia/Kolkata')::date END)
     RETURNING id`,
    [patient.id, patient.file_no, patient.name, patient.phone, callStatus, status],
  );
}

test.describe("GHM: a Calling pill combines with Booked", () => {
  let patients;
  let admin;
  let date;

  test.beforeAll(async () => {
    date = (await one(`SELECT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date)::text AS d`)).d;
    patients = [
      await buildPatient(),
      await buildPatient(),
      await buildPatient(),
      await buildPatient(),
      await buildPatient(),
    ];
    await appointmentToday(patients[0], "called");
    await appointmentToday(patients[1]);
    await appointmentToday(patients[2]);
    await appointmentToday(patients[3], null, "checkedin");
    await appointmentToday(patients[4], null, "seen");
    admin = await apiAs("admin");
  });

  test.afterAll(async () => {
    const ids = patients.map((p) => p.id);
    await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
    await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
  });

  const list = async (bucket) => {
    const res = await admin.get(
      `/api/ghm-appointments?date=${date}&limit=500&page=1&calls=all&bucket=${bucket}`,
    );
    expect(res.status()).toBe(200);
    const body = await res.json();
    const ours = new Set(patients.map((p) => p.id));
    return { ...body, ours: body.data.filter((r) => ours.has(r.patient_id)) };
  };

  test("1. Booked + Need to Call lists only booked patients nobody has spoken to", async () => {
    const r = await list("booked,not_called");
    expect(r.ours.map((row) => row.patient_id).sort()).toEqual(
      [patients[1].id, patients[2].id].sort(),
    );
    expect(r.total).toBe(r.summary.not_called);
    expect(r.total).toBe(r.data.length);
  });

  test("2. Booked + Spoke lists only the called one, and the Calling counts stay within Booked", async () => {
    const r = await list("booked,called");
    expect(r.ours.map((row) => row.patient_id)).toEqual([patients[0].id]);
    expect(r.total).toBe(r.summary.called);
    expect(r.summary.booked).toBe(r.total);
    const booked = await list("booked");
    expect(r.summary.called + r.summary.not_called).toBeLessThanOrEqual(booked.total);
  });

  test("3. the Excel export holds exactly the combined pills' rows", async () => {
    const shown = await list("booked,not_called");
    const res = await admin.get(
      `/api/ghm-appointments?date=${date}&limit=100&page=1&calls=all&bucket=booked,not_called&export=1`,
    );
    const exported = (await res.json()).data;
    expect(exported.map((r) => r.id).sort()).toEqual(shown.data.map((r) => r.id).sort());
    expect(exported.map((r) => r.patient_id)).not.toContain(patients[0].id);
  });

  test("4. two pills from the same section keep only the last", async () => {
    const r = await list("not_called,called");
    expect(r.ours.map((row) => row.patient_id)).toEqual([patients[0].id]);
  });

  test("5. Need to Call leaves out patients who are already checked in or seen", async () => {
    const r = await list("not_called");
    const ids = r.ours.map((row) => row.patient_id);
    expect(ids).not.toContain(patients[3].id);
    expect(ids).not.toContain(patients[4].id);
    expect(ids).toContain(patients[1].id);
  });

  test("6. a follow-up due today whose old visit was seen still needs a call", async () => {
    const due = await buildPatient();
    try {
      await query(
        `INSERT INTO appointments
           (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, time_slot,
            status, visit_type, preferred_date)
         VALUES ($1, $2, $3, $4, 'Dr E2E Banshali',
                 (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 28, '10:00', 'seen', 'Follow-Up',
                 (NOW() AT TIME ZONE 'Asia/Kolkata')::date)`,
        [due.id, due.file_no, due.name, due.phone],
      );
      const res = await admin.get(
        `/api/ghm-appointments?date=${date}&limit=500&page=1&calls=all&bucket=not_called`,
      );
      const ids = (await res.json()).data.map((r) => r.patient_id);
      expect(ids).toContain(due.id);
    } finally {
      await query(`DELETE FROM appointments WHERE patient_id = $1`, [due.id]);
      await query(`DELETE FROM patients WHERE id = $1`, [due.id]);
    }
  });

  test("7. on another date, Need to Call lists everyone not booked, whatever their call status", async () => {
    const [notBooked, booked] = [await buildPatient(), await buildPatient()];
    const ahead = (await one(`SELECT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date + 4)::text AS d`))
      .d;
    try {
      await query(
        `INSERT INTO appointments
           (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, time_slot,
            status, visit_type, preferred_date, call_status, call_date)
         VALUES ($1, $2, $3, $4, 'Dr E2E Banshali',
                 (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 20, '10:00', 'completed', 'Follow-Up',
                 $5::date, 'called', (NOW() AT TIME ZONE 'Asia/Kolkata')::date)`,
        [notBooked.id, notBooked.file_no, notBooked.name, notBooked.phone, ahead],
      );
      await query(
        `INSERT INTO appointments
           (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, time_slot,
            status, visit_type)
         VALUES ($1, $2, $3, $4, 'Dr E2E Banshali', $5::date, '12:30 PM to 1 PM', 'scheduled',
                 'Follow-Up')`,
        [booked.id, booked.file_no, booked.name, booked.phone, ahead],
      );
      const res = await admin.get(
        `/api/ghm-appointments?date=${ahead}&limit=500&page=1&calls=all&bucket=not_called`,
      );
      const ids = (await res.json()).data.map((r) => r.patient_id);
      expect(ids).toContain(notBooked.id);
      expect(ids).not.toContain(booked.id);
    } finally {
      const ids = [notBooked.id, booked.id];
      await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
      await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
    }
  });

  test("8. the Cancelled pill lists only that day's cancelled patients", async () => {
    const gone = await buildPatient();
    try {
      await query(
        `INSERT INTO appointments
           (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, time_slot,
            status, visit_type, booking_status)
         VALUES ($1, $2, $3, $4, 'Dr E2E Banshali', (NOW() AT TIME ZONE 'Asia/Kolkata')::date,
                 '12:30 PM to 1 PM', 'scheduled', 'Follow-Up', 'cancelled')`,
        [gone.id, gone.file_no, gone.name, gone.phone],
      );
      const r = await list("cancelled");
      const ids = r.data.map((row) => row.patient_id);
      expect(ids).toContain(gone.id);
      expect(ids).not.toContain(patients[1].id);
      expect(r.total).toBe(r.summary.cancelled);
    } finally {
      await query(`DELETE FROM appointments WHERE patient_id = $1`, [gone.id]);
      await query(`DELETE FROM patients WHERE id = $1`, [gone.id]);
    }
  });

  test("9. Pending lists only patients who have not arrived on that date and are not cancelled", async () => {
    const [arrived, waiting, gone] = [
      await buildPatient(),
      await buildPatient(),
      await buildPatient(),
    ];
    try {
      await appointmentToday(arrived, null, "checkedin");
      await appointmentToday(waiting);
      await appointmentToday(gone, null, "cancelled");
      const r = await list("pending_show");
      const ids = r.data.map((row) => row.patient_id);
      expect(ids).toContain(waiting.id);
      expect(ids).not.toContain(arrived.id);
      expect(ids).not.toContain(gone.id);
      expect(r.total).toBe(r.summary.pending_show);
    } finally {
      const ids = [arrived.id, waiting.id, gone.id];
      await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
      await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
    }
  });

  test("10. a patient due back after a first visit counts as Follow-up, not new", async () => {
    const back = await buildPatient();
    try {
      await query(
        `INSERT INTO appointments
           (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, time_slot,
            status, visit_type, preferred_date)
         VALUES ($1, $2, $3, $4, 'Dr E2E Banshali',
                 (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 40, '10:00', 'completed', 'New Patient',
                 (NOW() AT TIME ZONE 'Asia/Kolkata')::date)`,
        [back.id, back.file_no, back.name, back.phone],
      );
      const ids = (await list("follow_up")).data.map((r) => r.patient_id);
      expect(ids).toContain(back.id);
    } finally {
      await query(`DELETE FROM appointments WHERE patient_id = $1`, [back.id]);
      await query(`DELETE FROM patients WHERE id = $1`, [back.id]);
    }
  });

  test("11. the Not Booked pill leaves out cancelled patients", async () => {
    const [open, gone] = [await buildPatient(), await buildPatient()];
    try {
      for (const [p, booking] of [
        [open, null],
        [gone, "cancelled"],
      ]) {
        await query(
          `INSERT INTO appointments
             (patient_id, file_no, patient_name, phone, doctor_name, appointment_date,
              status, visit_type, booking_status)
           VALUES ($1, $2, $3, $4, 'Dr E2E Banshali', (NOW() AT TIME ZONE 'Asia/Kolkata')::date,
                   'scheduled', 'Follow-Up', $5)`,
          [p.id, p.file_no, p.name, p.phone, booking],
        );
      }
      const all = (await list("not_booked")).data.map((row) => row.patient_id);
      expect(all).toEqual(expect.arrayContaining([open.id, gone.id]));
      const r = await list("not_booked_active");
      const ids = r.data.map((row) => row.patient_id);
      expect(ids).toContain(open.id);
      expect(ids).not.toContain(gone.id);
      expect(r.total).toBe(r.summary.not_booked_active);
    } finally {
      const ids = [open.id, gone.id];
      await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
      await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
    }
  });

  test("12. New lists first-time patients and, with Follow-up, adds up to the total", async () => {
    const fresh = await buildPatient();
    try {
      await appointmentToday(fresh);
      await query(`UPDATE appointments SET visit_type = 'New Patient' WHERE patient_id = $1`, [
        fresh.id,
      ]);
      await query(
        `INSERT INTO appointments
           (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, status, visit_type)
         VALUES ($1, $2, $3, $4, 'Dr E2E Banshali',
                 (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 40, 'completed', 'New Patient')`,
        [patients[1].id, patients[1].file_no, patients[1].name, patients[1].phone],
      );
      const r = await list("new_patient");
      const ids = r.data.map((row) => row.patient_id);
      expect(ids).toContain(fresh.id);
      expect(ids).not.toContain(patients[1].id);
      expect(r.total).toBe(r.summary.new_patient);
      expect(r.summary.new_patient + r.summary.follow_up).toBe(r.summary.total);
    } finally {
      await query(`DELETE FROM appointments WHERE patient_id = $1`, [fresh.id]);
      await query(`DELETE FROM patients WHERE id = $1`, [fresh.id]);
    }
  });

  test("13. Pending leaves out a patient rescheduled to a later date, not one rescheduled to today", async () => {
    const made = [];
    for (let i = 0; i < 3; i++) made.push(await buildPatient());
    const [viaPreferred, viaCall, toToday] = made;
    const today = `(NOW() AT TIME ZONE 'Asia/Kolkata')::date`;
    try {
      for (const p of made) await appointmentToday(p);
      await query(`UPDATE appointments SET preferred_date = ${today} + 5 WHERE patient_id = $1`, [
        viaPreferred.id,
      ]);
      await query(
        `UPDATE appointments SET call_status = 'rescheduled', call_reschedule_date = ${today} + 5
          WHERE patient_id = $1`,
        [viaCall.id],
      );
      await query(
        `UPDATE appointments SET call_status = 'rescheduled', call_reschedule_date = ${today}
          WHERE patient_id = $1`,
        [toToday.id],
      );
      const r = await list("pending_show");
      const ids = r.data.map((row) => row.patient_id);
      expect(ids).toContain(toToday.id);
      expect(ids).not.toContain(viaPreferred.id);
      expect(ids).not.toContain(viaCall.id);
      expect(r.total).toBe(r.summary.pending_show);
    } finally {
      const ids = made.map((p) => p.id);
      await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
      await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
    }
  });

  test("14. the Pending pill still works in patient lookup", async () => {
    const res = await admin.get(
      `/api/ghm-appointments?date=${date}&limit=50&page=1&calls=all&mode=lookup&q=${encodeURIComponent(patients[1].file_no)}&bucket=pending_show`,
    );
    expect(res.status()).toBe(200);
    expect((await res.json()).data.map((row) => row.patient_id)).toContain(patients[1].id);
  });

  test("15. Pending shows preferred date today, else follow-up today, never past or future", async () => {
    const made = [];
    for (let i = 0; i < 5; i++) made.push(await buildPatient());
    const [prefToday, prefPast, fuToday, fuFuture, newToday] = made;
    const add = (p, dayOffset, status, pref, fu) =>
      query(
        `INSERT INTO appointments
           (patient_id, file_no, patient_name, phone, doctor_name, appointment_date,
            status, visit_type, preferred_date, follow_up_date, own_follow_up_date)
         VALUES ($1, $2, $3, $4, 'Dr E2E Banshali', $5::date + $6::int, $7, 'Follow-Up',
                 $5::date + $8::int, $5::date + $9::int, $5::date + $9::int)`,
        [p.id, p.file_no, p.name, p.phone, date, dayOffset, status, pref, fu],
      );
    try {
      await add(prefToday, -30, "completed", 0, 3);
      await add(prefPast, -30, "completed", -2, 0);
      await add(fuToday, -30, "completed", null, 0);
      await add(fuFuture, 0, "scheduled", null, 6);
      await add(newToday, 0, "scheduled", null, null);
      const r = await list("pending_show");
      const ids = r.data.map((row) => row.patient_id);
      for (const p of [prefToday, fuToday, newToday]) expect(ids).toContain(p.id);
      for (const p of [prefPast, fuFuture]) expect(ids).not.toContain(p.id);
      for (const row of r.data) {
        const due = row.preferred_date || row.follow_up_date || row.appointment_date;
        expect(String(due).slice(0, 10)).toBe(date);
      }
      expect(r.total).toBe(r.summary.pending_show);
    } finally {
      const ids = made.map((p) => p.id);
      await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
      await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
    }
  });

  test("16. Pending splits into booked and empty / not connected", async () => {
    const made = [];
    for (let i = 0; i < 5; i++) made.push(await buildPatient());
    const [booked, empty, notConnected, cameBooked, cancelled] = made;
    const add = async (p, booking, status = "scheduled") => {
      await appointmentToday(p, null, status);
      await query(`UPDATE appointments SET booking_status = $2 WHERE patient_id = $1`, [
        p.id,
        booking,
      ]);
    };
    try {
      await add(booked, "booked");
      await add(empty, null);
      await add(notConnected, "not_connected");
      await add(cameBooked, "booked", "checkedin");
      await add(cancelled, "cancelled");
      const mine = new Set(made.map((p) => p.id));
      for (const [bucket, want] of [
        ["pending_booked", [booked.id]],
        ["pending_not_connected", [empty.id, notConnected.id]],
      ]) {
        const r = await list(bucket);
        const ids = r.data.map((row) => row.patient_id).filter((id) => mine.has(id));
        expect(ids.sort()).toEqual(want.sort());
        expect(r.total).toBe(r.summary[bucket]);
      }
    } finally {
      const ids = made.map((p) => p.id);
      await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
      await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
    }
  });

  test("17. Rescheduled holds everyone else still to come, so the three add up", async () => {
    const made = [];
    for (let i = 0; i < 6; i++) made.push(await buildPatient());
    const [booked, empty, marked, moved, came, cancelled] = made;
    const add = async (p, booking, status = "scheduled") => {
      await appointmentToday(p, null, status);
      await query(`UPDATE appointments SET booking_status = $2 WHERE patient_id = $1`, [
        p.id,
        booking,
      ]);
    };
    try {
      await add(booked, "booked");
      await add(empty, null);
      await add(marked, "rescheduled");
      await add(moved, "booked");
      await query(`UPDATE appointments SET preferred_date = $2::date + 5 WHERE patient_id = $1`, [
        moved.id,
        date,
      ]);
      await add(came, "rescheduled", "checkedin");
      await add(cancelled, "cancelled");
      const mine = new Set(made.map((p) => p.id));
      const r = await list("pending_rescheduled");
      const ids = r.data.map((row) => row.patient_id).filter((id) => mine.has(id));
      expect(ids.sort()).toEqual([marked.id, moved.id].sort());
      expect(r.total).toBe(r.summary.pending_rescheduled);
      const everyone = await list("");
      const arrived = ["seen", "completed", "in_visit", "checkedin", "prepped", "no_show"];
      const open = everyone.data.filter(
        (row) =>
          ![row.status, row.booking_status, row.call_status_any].includes("cancelled") &&
          !(
            String(row.appointment_date).slice(0, 10) === date &&
            arrived.includes(String(row.status).toLowerCase())
          ),
      );
      const s = everyone.summary;
      expect(s.pending_booked + s.pending_not_connected + s.pending_rescheduled).toBe(open.length);
    } finally {
      const ids = made.map((p) => p.id);
      await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
      await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
    }
  });

  test("18. a rebooked patient with an old Cancelled call status is not in Cancelled", async () => {
    const [rebooked, gone] = [await buildPatient(), await buildPatient()];
    try {
      await appointmentToday(rebooked, "cancelled");
      await query(`UPDATE appointments SET booking_status = 'booked' WHERE patient_id = $1`, [
        rebooked.id,
      ]);
      await appointmentToday(gone, "cancelled");
      const idsIn = async (bucket) => (await list(bucket)).data.map((row) => row.patient_id);
      const cancelled = await idsIn("cancelled");
      expect(cancelled).toContain(gone.id);
      expect(cancelled).not.toContain(rebooked.id);
      expect(await idsIn("pending_booked")).toContain(rebooked.id);
      expect(await idsIn("coming_today")).toContain(rebooked.id);
    } finally {
      const ids = [rebooked.id, gone.id];
      await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
      await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
    }
  });

  test("19. today splits into Confirmed (booked) and Walk-in (came without a booking)", async () => {
    const made = [];
    for (let i = 0; i < 6; i++) made.push(await buildPatient());
    const [booked, unbooked, cameBooked, walkIn, sibling, done] = made;
    const mark = (p) =>
      query(`UPDATE appointments SET booking_status = 'booked' WHERE patient_id = $1`, [p.id]);
    try {
      await appointmentToday(booked);
      await mark(booked);
      await appointmentToday(unbooked);
      await appointmentToday(cameBooked, null, "checkedin");
      await mark(cameBooked);
      await appointmentToday(walkIn, null, "checkedin");
      await appointmentToday(sibling, null, "checkedin");
      await query(
        `INSERT INTO appointments
           (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, status,
            visit_type, booking_status, preferred_date, preferred_time_slot)
         VALUES ($1, $2, $3, $4, 'Dr E2E Banshali', $5::date - 30, 'completed', 'Follow-Up',
                 'booked', $5::date, '11 AM to 12 PM')`,
        [sibling.id, sibling.file_no, sibling.name, sibling.phone, date],
      );
      await appointmentToday(done);
      await mark(done);
      await query(`UPDATE appointments SET status = 'completed' WHERE patient_id = $1`, [done.id]);
      const mine = new Set(made.map((p) => p.id));
      const idsIn = async (bucket) => {
        const r = await list(bucket);
        expect(r.total).toBe(r.summary[bucket]);
        return r.data.map((row) => row.patient_id).filter((id) => mine.has(id));
      };
      expect((await idsIn("coming_today")).sort()).toEqual(
        [booked.id, cameBooked.id, sibling.id, done.id].sort(),
      );
      expect(await idsIn("walk_in")).toEqual([walkIn.id]);
    } finally {
      const ids = made.map((p) => p.id);
      await query(
        `DELETE FROM appointment_change_log WHERE appointment_id IN
           (SELECT id FROM appointments WHERE patient_id = ANY($1::int[]))`,
        [ids],
      );
      await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
      await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
    }
  });

  test("20. a booking moved to this day is Confirmed, one moved away or left undated is not", async () => {
    const made = [];
    for (let i = 0; i < 4; i++) made.push(await buildPatient());
    const [movedIn, movedAway, undated, cameMovedIn] = made;
    const reschedule = (p, days) =>
      query(
        `UPDATE appointments SET booking_status = 'rescheduled', preferred_date = $2::date + $3::int
          WHERE patient_id = $1`,
        [p.id, date, days],
      );
    try {
      await appointmentToday(movedIn);
      await reschedule(movedIn, 0);
      await appointmentToday(movedAway);
      await reschedule(movedAway, 5);
      await appointmentToday(undated);
      await reschedule(undated, null);
      await appointmentToday(cameMovedIn, null, "checkedin");
      await reschedule(cameMovedIn, 0);
      const mine = new Set(made.map((p) => p.id));
      const idsIn = async (bucket) => {
        const r = await list(bucket);
        expect(r.total).toBe(r.summary[bucket]);
        return r.data.map((row) => row.patient_id).filter((id) => mine.has(id));
      };
      expect((await idsIn("coming_today")).sort()).toEqual([movedIn.id, cameMovedIn.id].sort());
      expect(await idsIn("walk_in")).toEqual([]);
    } finally {
      const ids = made.map((p) => p.id);
      await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
      await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
    }
  });
});

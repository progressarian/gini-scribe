import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../helpers/db.mjs";
import { apiAs } from "../helpers/auth.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { buildVisitPayloadFromDb, withAppointmentRxContext } =
  await import("../../server/services/prescriptionAutoSave.js");
const { buildPrescriptionHtml } = await import("../../server/templates/prescriptionTemplate.js");
const { rxForVisit, printStateOf } = await import("../../server/services/giniflow/printRx.js");
const { atSide } = await import("../../server/services/giniflow/consultScope.js");
const { getRxPatient } = await import("../../server/services/giniflow/rxStation.js");

const tag = newTag();
let ids;
const printed = [];

const planFor = (visit, days) =>
  query(
    `INSERT INTO giniflow_care_plans (visit_id, next_visit_date, next_visit_interval)
     VALUES ($1, $2::date + $3::int, $3::text || ' days')`,
    [visit, ids.day, days],
  );

const orderFor = async (visit, urgency, tests, actorRole = "mo_sd") => {
  const { rows } = await query(
    `INSERT INTO giniflow_lab_orders (visit_id, urgency) VALUES ($1, $2) RETURNING id`,
    [visit, urgency],
  );
  await query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name)
     SELECT $1, unnest($2::text[])`,
    [rows[0].id, tests],
  );
  await query(
    `INSERT INTO giniflow_lab_order_events (lab_order_id, track, status, actor_role)
     VALUES ($1, 'payment', 'pending', $2)`,
    [rows[0].id, actorRole],
  );
};

const printedVisit = async (label, daysAgo = 0) => {
  const made = await extraVisit(ids, label, { healthray: false });
  await query(`UPDATE giniflow_visits SET visit_date = visit_date - $2::int WHERE id = $1`, [
    made.visit,
    daysAgo,
  ]);
  await query(
    `WITH c AS (
       INSERT INTO consultations (patient_id, visit_date, visit_type, status)
       SELECT patient_id, visit_date, 'OPD', 'completed' FROM giniflow_visits WHERE id = $1
       RETURNING id, patient_id, visit_date)
     INSERT INTO documents (patient_id, consultation_id, doc_type, title, doc_date, source,
                            storage_path, extracted_data)
     SELECT patient_id, id, 'prescription', 'Rx', visit_date, 'visit', 'e2e/rx.pdf',
            jsonb_build_object('builtAt', NOW())
       FROM c`,
    [made.visit],
  );
  printed.push(made.patient);
  return made;
};

const stateOf = async (visit) => printStateOf(await rxForVisit(visit, getPool()));

test.describe.serial("G188 the prescription prints the next visit and tests set late", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    await query(`DELETE FROM documents WHERE patient_id = ANY($1)`, [printed]);
    await query(`DELETE FROM consultations WHERE patient_id = ANY($1)`, [printed]);
    await tearDown(ids);
  });

  test("1. a visit with no linked appointment prints its date and tests", async () => {
    const made = await extraVisit(ids, "NoAppt", { healthray: false });
    await query(`UPDATE giniflow_visits SET appointment_id = NULL WHERE id = $1`, [made.visit]);
    await planFor(made.visit, 25);
    await orderFor(made.visit, "tomorrow", ["FBS", "HOMA-IR"]);
    await orderFor(made.visit, "next_visit", ["Lipid Profile"]);
    const data = await buildVisitPayloadFromDb(made.patient, { visitId: made.visit });
    expect(data.floorTests.map((t) => t.name).sort()).toEqual(["FBS", "HOMA-IR"]);
    const html = buildPrescriptionHtml(data);
    expect(html).toContain("FOLLOW UP AFTER 25 days");
    expect(html).toContain("Lipid Profile");
    expect(html).toContain("HOMA-IR");
    expect(html).not.toContain("To be scheduled");
  });

  test("2. tests ordered after finalizing make the saved copy out of date", async () => {
    const made = await printedVisit("LateTest");
    expect(await stateOf(made.visit)).toMatchObject({ rxStale: false, canPrint: true });
    await orderFor(made.visit, "tomorrow", ["FBS"]);
    expect(await stateOf(made.visit)).toMatchObject({ rxStale: true, canPrint: false });
    expect(await getRxPatient(made.visit, getPool())).toMatchObject({
      rxStale: true,
      canPrint: false,
    });
  });

  test("3. a next visit set after finalizing makes the saved copy out of date", async () => {
    const made = await printedVisit("LateDate");
    await planFor(made.visit, 25);
    expect(await stateOf(made.visit)).toMatchObject({ rxStale: true, canPrint: false });
  });

  test("4. an order raised by the billing counter leaves the copy alone", async () => {
    const made = await printedVisit("Counter");
    await orderFor(made.visit, "today", ["CBC"], "reception");
    expect(await stateOf(made.visit)).toMatchObject({ rxStale: false, canPrint: true });
  });

  test("5. a prescription from an earlier day is never rebuilt for a plan change", async () => {
    const made = await printedVisit("OldDay", 3);
    await planFor(made.visit, 25);
    expect(await stateOf(made.visit)).toMatchObject({ rxStale: false, canPrint: true });
  });

  test("6. with two doctors, the consultant's copy prints the consultant's own date", async () => {
    const made = await extraVisit(ids, "TwoDocs", { healthray: false });
    const consult = async (side, doctorId, appointment, days) => {
      const { id } = await one(
        `INSERT INTO giniflow_visit_consults (visit_id, side, doctor_id, appointment_id)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [made.visit, side, doctorId, appointment],
      );
      await query(
        `INSERT INTO giniflow_care_plans (visit_id, consult_id, next_visit_date, next_visit_interval)
         VALUES ($1, $2, $3::date + $4::int, $4::text || ' days')`,
        [made.visit, id, ids.day, days],
      );
    };
    await consult("chief", CONSULTANTS.banshali.id, made.appointment, 10);
    await consult("sd", CONSULTANTS.rahul.id, null, 25);
    const timingFor = async (side) =>
      (
        await atSide(side, () =>
          buildVisitPayloadFromDb(made.patient, {
            appointmentId: made.appointment,
            visitId: made.visit,
          }),
        )
      ).appt_plan.follow_up.timing;
    expect(await timingFor("sd")).toBe("25 days");
    expect(await timingFor("chief")).toBe("10 days");
  });

  const doctorsOn = async (made, appointmentId = null) => {
    const payload = await buildVisitPayloadFromDb(made.patient, {
      appointmentId,
      visitId: made.visit,
    });
    const saved = await withAppointmentRxContext(made.patient, appointmentId, payload, {
      visitId: made.visit,
    });
    return { preview: payload.doctor.name, saved: saved.doctor.name, payload };
  };

  test("7. with no linked appointment, both copies name the visit's own doctor", async () => {
    const made = await extraVisit(ids, "OwnDoctor", { healthray: false });
    await query(`UPDATE giniflow_visits SET appointment_id = NULL WHERE id = $1`, [made.visit]);
    await query(
      `UPDATE appointments SET doctor_name = $2, appointment_date = appointment_date + 9
        WHERE id = $1`,
      [made.appointment, CONSULTANTS.rahul.name],
    );
    const { preview, saved, payload } = await doctorsOn(made);
    expect(preview).toBe(CONSULTANTS.banshali.name);
    expect(saved).toBe(CONSULTANTS.banshali.name);
    expect(buildPrescriptionHtml(payload)).toContain(CONSULTANTS.banshali.name);

    await query(`UPDATE appointments SET appointment_date = $2::date WHERE id = $1`, [
      made.appointment,
      ids.day,
    ]);
    expect(await doctorsOn(made)).toMatchObject({
      preview: CONSULTANTS.banshali.name,
      saved: CONSULTANTS.banshali.name,
    });
  });

  test("8. a linked appointment still names its own doctor", async () => {
    const made = await extraVisit(ids, "Linked", { healthray: false });
    await query(`UPDATE appointments SET doctor_name = $2 WHERE id = $1`, [
      made.appointment,
      CONSULTANTS.beant.name,
    ]);
    expect(await doctorsOn(made, made.appointment)).toMatchObject({
      preview: CONSULTANTS.beant.name,
      saved: CONSULTANTS.beant.name,
    });
  });

  test("9. with two doctors, each copy names the doctor who wrote it", async () => {
    const made = await extraVisit(ids, "TwoNames", { healthray: false });
    await query(`UPDATE appointments SET doctor_name = $2 WHERE id = $1`, [
      made.appointment,
      CONSULTANTS.banshali.name,
    ]);
    await query(
      `INSERT INTO giniflow_visit_consults (visit_id, side, doctor_id, appointment_id)
       VALUES ($1, 'chief', $2, $3), ($1, 'sd', $4, NULL)`,
      [made.visit, CONSULTANTS.banshali.id, made.appointment, CONSULTANTS.rahul.id],
    );
    for (const [side, name] of [
      ["chief", CONSULTANTS.banshali.name],
      ["sd", CONSULTANTS.rahul.name],
    ]) {
      expect(await atSide(side, () => doctorsOn(made, made.appointment))).toMatchObject({
        preview: name,
        saved: name,
      });
    }
  });

  test("10. a copy made before this fix is remade even when the plan is older", async () => {
    const made = await printedVisit("OldCopy");
    await planFor(made.visit, 25);
    await query(
      `UPDATE documents SET extracted_data = extracted_data - 'builtAt',
              created_at = NOW() + INTERVAL '1 minute' WHERE patient_id = $1`,
      [made.patient],
    );
    expect(await stateOf(made.visit)).toMatchObject({ rxStale: true, canPrint: false });
    expect(await getRxPatient(made.visit, getPool())).toMatchObject({ rxStale: true });
    await query(
      `UPDATE documents
          SET extracted_data = extracted_data || jsonb_build_object('builtAt', NOW())
        WHERE patient_id = $1`,
      [made.patient],
    );
    expect(await stateOf(made.visit)).toMatchObject({ rxStale: false, canPrint: true });
  });

  test("11. a copy made before this fix stays when the visit has no plan", async () => {
    const made = await printedVisit("OldNoPlan");
    await query(
      `UPDATE documents SET extracted_data = extracted_data - 'builtAt' WHERE patient_id = $1`,
      [made.patient],
    );
    expect(await stateOf(made.visit)).toMatchObject({ rxStale: false, canPrint: true });
  });

  test("12. an old browser tab that sends a null body still reaches the re-issue", async () => {
    const made = await extraVisit(ids, "NullBody", { healthray: false });
    const api = await apiAs("admin");
    for (const data of ["null", "{}"]) {
      const response = await api.post(`/api/giniflow/stations/rx/${made.visit}/reissue`, {
        headers: { "content-type": "application/json" },
        data: Buffer.from(data),
      });
      expect(response.status()).toBe(409);
      expect(await response.json()).toMatchObject({ reason: "not_finalized" });
    }
    await api.dispose();
  });
});

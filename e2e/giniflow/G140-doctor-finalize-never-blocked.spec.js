import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs } from "../helpers/auth.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;
let made;

const visitRow = async () =>
  (await query(`SELECT current_status FROM giniflow_visits WHERE id = $1`, [made.visit])).rows[0];

test.describe.serial("G140 the doctor can finalize the prescription in every condition", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "NoBlock", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'with_vitals' WHERE id = $1`, [
      made.visit,
    ]);
    const { db } = await import("../billing/phase4b/p4b-refunds.mjs");
    const rx = await import("../../server/services/giniflow/prescription.js");
    await rx.addItem(
      made.visit,
      {
        medicineName: "G140 Glycomet",
        pharmacyMatch: "G140 Glycomet",
        dose: "500 mg",
        frequency: "BD",
        changeType: "new",
        proposedBy: CONSULTANTS.banshali.id,
      },
      db,
    );
    await query(
      `INSERT INTO giniflow_care_plans (visit_id, lab_at_gini) VALUES ($1, false)
       ON CONFLICT (visit_id) DO UPDATE SET lab_at_gini = false`,
      [made.visit],
    );
  });

  test.afterAll(async () => {
    if (made) {
      await query(`DELETE FROM giniflow_care_plans WHERE visit_id = $1`, [made.visit]);
      await query(`DELETE FROM documents WHERE patient_id = $1`, [made.patient]).catch(() => {});
      await query(`DELETE FROM medications WHERE patient_id = $1`, [made.patient]);
      await query(`DELETE FROM consultations WHERE patient_id = $1`, [made.patient]);
    }
    await tearDown(ids);
  });

  test("1. before the doctor step, with no next visit and a proposal not reviewed, Finalize goes through once the lab question is answered", async () => {
    const pending = await query(
      `SELECT count(*)::int AS n FROM giniflow_rx_items
        WHERE visit_id = $1 AND approval_status = 'pending'`,
      [made.visit],
    );
    expect(pending.rows[0].n).toBe(1);

    const doctor = await apiAs("banshali");
    const res = await doctor.post(`/api/giniflow/stations/doctor/${made.visit}/finalize`, {
      data: { confirm: true },
    });
    expect(res.status(), await res.text()).toBe(200);
    expect((await res.json()).medicines).toBe(1);
    expect((await visitRow()).current_status).toBe("rx_pending");

    const meds = await query(`SELECT name FROM medications WHERE patient_id = $1`, [made.patient]);
    expect(meds.rows.map((r) => r.name)).toContain("G140 Glycomet");
  });

  test("2. a finalized consultation is still not finalized a second time", async () => {
    const doctor = await apiAs("banshali");
    const again = await doctor.post(`/api/giniflow/stations/doctor/${made.visit}/finalize`, {
      data: { confirm: true },
    });
    expect(again.status()).toBe(409);
    expect((await again.json()).error).toMatch(/already finalized/i);
  });
});

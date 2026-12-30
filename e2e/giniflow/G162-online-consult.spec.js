import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import { formatDate } from "../../shared/dateFormat.js";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;
let made;
let chief;

const plusDays = (n) => {
  const d = new Date(Date.now() + 330 * 60000);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dmy = (iso) => formatDate(iso);

const planRow = async (visitId) =>
  (
    await query(
      `SELECT next_visit_date::text AS next_visit_date, lab_at_gini,
              lab_test_date::text AS lab_test_date,
              online_consult_date::text AS online_consult_date, online_consult_note
         FROM giniflow_care_plans WHERE visit_id = $1`,
      [visitId],
    )
  ).rows[0];

const carePlan = (extra) => ({ treatment: "G162", goals: [], ...extra });
const NOTE = "Follow up online with a fasting glucose chart";

test.describe.serial("G162 online consultation on the next visit", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "Online", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'with_vitals' WHERE id = $1`, [
      made.visit,
    ]);
    const { db } = await import("../billing/phase4b/p4b-refunds.mjs");
    const rx = await import("../../server/services/giniflow/prescription.js");
    await rx.addItem(
      made.visit,
      {
        medicineName: "G162 Glycomet",
        pharmacyMatch: "G162 Glycomet",
        dose: "500 mg",
        frequency: "BD",
        changeType: "new",
        proposedBy: CONSULTANTS.banshali.id,
      },
      db,
    );
  });

  test.afterAll(async () => {
    for (const v of [made, chief].filter(Boolean)) {
      await query(`DELETE FROM giniflow_plan_suggestions WHERE visit_id = $1`, [v.visit]);
      await query(`DELETE FROM giniflow_care_plans WHERE visit_id = $1`, [v.visit]);
      await query(`DELETE FROM documents WHERE patient_id = $1`, [v.patient]).catch(() => {});
      await query(`DELETE FROM medications WHERE patient_id = $1`, [v.patient]);
      await query(`DELETE FROM consultations WHERE patient_id = $1`, [v.patient]);
    }
    await tearDown(ids);
  });

  test("1. the doctor's care plan saves an online consultation alongside the clinic visit", async () => {
    const doctor = await apiAs("banshali");
    const saved = await doctor.put(`/api/giniflow/stations/doctor/${made.visit}/care-plan`, {
      data: carePlan({
        nextVisitDate: plusDays(90),
        nextVisitInterval: "3 months",
        onlineConsultDate: plusDays(7),
        onlineConsultNote: NOTE,
      }),
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    const row = await planRow(made.visit);
    expect(row.online_consult_date).toBe(plusDays(7));
    expect(row.online_consult_note).toBe(NOTE);
    expect(row.next_visit_date).not.toBeNull();

    const consult = await doctor.get(`/api/giniflow/stations/doctor/${made.visit}`);
    expect(consult.ok(), await consult.text()).toBeTruthy();
    const body = await consult.json();
    expect(body.carePlan.online_consult_date).toBe(plusDays(7));
    expect(body.carePlan.online_consult_note).toBe(NOTE);
    await doctor.dispose();
  });

  test("2. a later save without the field keeps it, an empty date clears it and its note", async () => {
    const doctor = await apiAs("banshali");
    await doctor.put(`/api/giniflow/stations/doctor/${made.visit}/care-plan`, {
      data: carePlan({ nextVisitDate: plusDays(90), nextVisitInterval: "3 months" }),
    });
    expect((await planRow(made.visit)).online_consult_date).toBe(plusDays(7));

    await doctor.put(`/api/giniflow/stations/doctor/${made.visit}/care-plan`, {
      data: carePlan({
        nextVisitDate: plusDays(90),
        nextVisitInterval: "3 months",
        onlineConsultDate: null,
        onlineConsultNote: NOTE,
      }),
    });
    const cleared = await planRow(made.visit);
    expect(cleared.online_consult_date).toBeNull();
    expect(cleared.online_consult_note).toBeNull();

    const bad = await doctor.put(`/api/giniflow/stations/doctor/${made.visit}/care-plan`, {
      data: carePlan({ onlineConsultDate: "next week" }),
    });
    expect(bad.status()).toBe(400);
    await doctor.dispose();
  });

  test("3. it is printed on the prescription after finalize", async () => {
    const doctor = await apiAs("banshali");
    await doctor.put(`/api/giniflow/stations/doctor/${made.visit}/care-plan`, {
      data: carePlan({
        nextVisitDate: plusDays(90),
        nextVisitInterval: "3 months",
        onlineConsultDate: plusDays(7),
        onlineConsultNote: NOTE,
      }),
    });
    const res = await doctor.post(`/api/giniflow/stations/doctor/${made.visit}/finalize`, {
      data: { confirm: true },
    });
    expect(res.status(), await res.text()).toBe(200);
    await doctor.dispose();

    const { appointmentNextVisit } =
      await import("../../server/services/giniflow/visitNextVisit.js");
    const { db } = await import("../billing/phase4b/p4b-refunds.mjs");
    const next = await appointmentNextVisit(made.appointment, db);
    expect(next.onlineConsult).toEqual({ date: plusDays(7), note: NOTE });

    const { buildPrescriptionHtml } =
      await import("../../server/templates/prescriptionTemplate.js");
    const html = await buildPrescriptionHtml({
      patient: { name: "G162" },
      onlineConsult: next.onlineConsult,
    });
    expect(html).toContain(`<b>Online consultation:</b> on ${dmy(plusDays(7))} — ${NOTE}`);
  });

  test("4. the Rx desk sees the dates and can change them; other roles cannot", async () => {
    await query(`UPDATE giniflow_visits SET current_status = 'with_rx' WHERE id = $1`, [
      made.visit,
    ]);
    const desk = await apiAs("nurse");
    const got = await desk.get(`/api/giniflow/stations/rx/${made.visit}`);
    expect(got.ok(), await got.text()).toBeTruthy();
    const dates = (await got.json()).visitDates;
    expect(dates.onlineConsult).toEqual({ date: plusDays(7), note: NOTE });
    expect(dates.nextVisitDate).not.toBe("");

    const changed = await desk.put(`/api/giniflow/stations/rx/${made.visit}/next-visit`, {
      data: {
        labAtGini: true,
        labTestDate: plusDays(80),
        onlineConsultDate: plusDays(14),
        onlineConsultNote: "Share sugar readings on the call",
      },
    });
    expect(changed.ok(), await changed.text()).toBeTruthy();
    const row = await planRow(made.visit);
    expect(row).toMatchObject({
      lab_at_gini: true,
      lab_test_date: plusDays(80),
      online_consult_date: plusDays(14),
      online_consult_note: "Share sugar readings on the call",
    });
    expect(row.next_visit_date).toBe(dates.nextVisitDate);
    await desk.dispose();

    const lab = await apiAs("lab");
    const refused = await lab.put(`/api/giniflow/stations/rx/${made.visit}/next-visit`, {
      data: { onlineConsultDate: plusDays(20) },
    });
    expect(refused.status()).toBe(403);
    await lab.dispose();
  });

  test("5. /ghm shows the online consultation on the visit row and OBT can move it", async () => {
    const obt = await apiAs("obt_one");
    const list = await obt.get(`/api/ghm-appointments?date=${ids.day}&limit=500&page=1&calls=all`);
    expect(list.ok(), await list.text()).toBeTruthy();
    const row = (await list.json()).data.find((r) => r.id === made.appointment);
    expect(row?.online_consult).toEqual({
      date: plusDays(14),
      note: "Share sugar readings on the call",
    });

    const moved = await obt.patch(`/api/ghm-appointments/${made.appointment}/online-consult`, {
      data: { date: plusDays(16), note: row.online_consult.note },
    });
    expect(moved.ok(), await moved.text()).toBeTruthy();
    expect((await moved.json()).online_consult.date).toBe(plusDays(16));
    expect((await planRow(made.visit)).online_consult_date).toBe(plusDays(16));

    const badDate = await obt.patch(`/api/ghm-appointments/${made.appointment}/online-consult`, {
      data: { date: "16/12/2026" },
    });
    expect(badDate.status()).toBe(400);

    const noVisit = await obt.patch(`/api/ghm-appointments/999999999/online-consult`, {
      data: { date: plusDays(16) },
    });
    expect(noVisit.status()).toBe(404);
    await obt.dispose();
  });

  test("6. online consultations count against the online follow-up limit, not the clinic one", async () => {
    const admin = await apiAs("admin");
    const day = plusDays(16);
    const online = await admin.get(
      `/api/giniflow/follow-up-load?from=${day}&to=${day}&mode=online`,
    );
    const physical = await admin.get(`/api/giniflow/follow-up-load?from=${day}&to=${day}`);
    expect((await online.json()).days[day]).toBeGreaterThanOrEqual(1);
    const before = (await physical.json()).days[day] || 0;

    await query(`UPDATE giniflow_care_plans SET online_consult_date = NULL WHERE visit_id = $1`, [
      made.visit,
    ]);
    const after = await admin.get(`/api/giniflow/follow-up-load?from=${day}&to=${day}`);
    expect((await after.json()).days[day] || 0).toBe(before);
    await query(
      `UPDATE giniflow_care_plans SET online_consult_date = $2::date WHERE visit_id = $1`,
      [made.visit, day],
    );
    await admin.dispose();
  });

  test("7. a Chief's next-visit suggestion carries the online consultation into the plan", async () => {
    chief = await extraVisit(ids, "OnlineChief", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'with_sd' WHERE id = $1`, [
      chief.visit,
    ]);
    const admin = await apiAs("admin");
    const saved = await admin.put(
      `/api/giniflow/stations/mo/${chief.visit}/suggestions/next_visit`,
      {
        data: {
          value: {
            date: plusDays(60),
            interval: "2 months",
            onlineConsultDate: plusDays(10),
            onlineConsultNote: NOTE,
          },
        },
      },
    );
    expect(saved.ok(), await saved.text()).toBeTruthy();
    const { rows } = await query(
      `SELECT id, value FROM giniflow_plan_suggestions
        WHERE visit_id = $1 AND field = 'next_visit'`,
      [chief.visit],
    );
    expect(rows[0].value).toMatchObject({
      onlineConsultDate: plusDays(10),
      onlineConsultNote: NOTE,
    });

    const doctor = await apiAs("banshali");
    const decided = await doctor.patch(`/api/giniflow/stations/doctor/suggestions/${rows[0].id}`, {
      data: { status: "accepted" },
    });
    expect(decided.ok(), await decided.text()).toBeTruthy();
    expect(await planRow(chief.visit)).toMatchObject({
      online_consult_date: plusDays(10),
      online_consult_note: NOTE,
    });
    await doctor.dispose();
    await admin.dispose();
  });

  test("8. the Rx desk shows the dates and edits them from the pane", async ({ page }) => {
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role)
       VALUES ($1, 'checked_in', 'reception')`,
      [made.visit],
    );
    await query(`UPDATE giniflow_visits SET current_status = 'with_rx' WHERE id = $1`, [
      made.visit,
    ]);
    await loginAs(page, "admin");
    const name = `P4 Online ${ids.tag}`;
    await gotoReady(page, "/giniflow/station/rx", () => page.getByText(name).first());
    await page.getByText(name).first().click();
    const section = page.locator(".rx-dates").first();
    await expect(section.getByText("Online consultation")).toBeVisible();
    await expect(section.getByText("Share sugar readings on the call")).toBeVisible();
    await section.getByRole("button", { name: "Change dates" }).click();
    const toggle = page.getByRole("switch", { name: /Online consultation/ });
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await page
      .getByLabel("Instructions for the patient")
      .fill("Send the glucose chart on WhatsApp");
    await expect
      .poll(async () => (await planRow(made.visit)).online_consult_note, { timeout: 10000 })
      .toBe("Send the glucose chart on WhatsApp");
  });

  test("9. the /ghm sheet shows the Online Consultation column with the date and instructions", async ({
    page,
  }) => {
    const fileNo = (await query(`SELECT file_no FROM patients WHERE id = $1`, [made.patient]))
      .rows[0].file_no;
    await loginAs(page, "obt_one");
    await gotoReady(page, "/ghm", () => page.getByRole("heading", { name: "Daily Patient Sheet" }));
    await expect(page.getByRole("columnheader", { name: "Online Consultation" })).toBeVisible();
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByPlaceholder(/Search this date/).fill(fileNo);
    const row = page.locator("tr", { hasText: `P4 Online ${ids.tag}` }).first();
    await expect(row).toBeVisible({ timeout: 15000 });
    await expect(
      row.getByRole("button", { name: /^Online consultation date: (?!not set)/ }),
    ).toBeVisible();
    await expect(row.getByText("Send the glucose chart on WhatsApp")).toBeVisible();
  });
});

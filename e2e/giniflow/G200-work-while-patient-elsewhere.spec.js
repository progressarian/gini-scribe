import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { CONSULTANTS, USERS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { seedDraftFromRegimen } = await import("../../server/services/giniflow/prescription.js");

const tag = newTag();
const patients = [];
let ids;

const mo = (made, path = "") => `/api/giniflow/stations/mo/${made.visit}${path}`;
const doctor = (made, path = "") => `/api/giniflow/stations/doctor/${made.visit}${path}`;

const addToChart = (patient, name, dose = "500 mg") =>
  one(
    `INSERT INTO medications (patient_id, name, pharmacy_match, dose, frequency, is_active)
     VALUES ($1, $2, $2, $3, 'OD', true) RETURNING id`,
    [patient, name, dose],
  );

const place = async (label, status, { doctorId, sdId = null, results = "none", lab } = {}) => {
  const made = await extraVisit(ids, label, { healthray: false, doctorId });
  patients.push(made.patient);
  await query(
    `UPDATE giniflow_visits SET current_status = $2, results_status = $3, assigned_sd_id = $4
      WHERE id = $1`,
    [made.visit, status, results, sdId],
  );
  await query(
    `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
     VALUES ($1, 'checked_in', 'reception', NOW() - interval '40 minutes'),
            ($1, $2, 'system', NOW() - interval '20 minutes')`,
    [made.visit, status],
  );
  await addToChart(made.patient, `KEEP ONE ${label}`);
  await addToChart(made.patient, `KEEP TWO ${label}`);
  if (lab) {
    const order = await one(
      `INSERT INTO giniflow_lab_orders (visit_id, urgency, sample_status)
       VALUES ($1, 'today', $2) RETURNING id`,
      [made.visit, lab],
    );
    await query(
      `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) VALUES ($1, 'HbA1c')`,
      [order.id],
    );
  }
  return { ...made, label };
};

const visitOf = (made) =>
  one(
    `SELECT current_status, assigned_sd_id,
            (SELECT count(*)::int FROM giniflow_visit_events e WHERE e.visit_id = v.id) AS events
       FROM giniflow_visits v WHERE id = $1`,
    [made.visit],
  );

const draftOf = async (made) =>
  (
    await query(
      `SELECT medicine_name, dose FROM giniflow_rx_items WHERE visit_id = $1 ORDER BY medicine_name`,
      [made.visit],
    )
  ).rows;

const namesIn = (rows) => rows.map((r) => r.medicine_name);
const kept = (made) => [`KEEP ONE ${made.label}`, `KEEP TWO ${made.label}`];

const ok = async (response) => {
  expect(response.status(), await response.text()).toBeLessThan(300);
  return response.json();
};

const nextVisit = () => {
  const date = new Date(`${ids.day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 60);
  return { date: date.toISOString().slice(0, 10), interval: "2 months", labAtGini: false };
};

test.describe.serial("G200 work on a patient who is at another section", () => {
  test.setTimeout(120_000);

  test.beforeAll(async () => {
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    for (const patient of patients) {
      for (const table of [
        "rx_parameter_overrides",
        "vitals",
        "diagnosis_removal_history",
        "diagnoses",
        "medications",
      ])
        await query(`DELETE FROM ${table} WHERE patient_id = $1`, [patient]);
    }
    await tearDown(ids);
  });

  test("1. a Chief's patient waiting for the doctor with a test running takes every entry and stays put", async () => {
    const made = await place("Lab", "ready_for_doctor", { lab: "processing" });
    const before = await visitOf(made);
    const api = await apiAs("admin");
    try {
      const queue = await ok(await api.get("/api/giniflow/stations/mo/queue"));
      expect(queue.waitingForDoctor.map((c) => c.visitId)).toContain(made.visit);
      expect(queue.done.map((c) => c.visitId)).not.toContain(made.visit);
      expect(await ok(await api.get(mo(made)))).toMatchObject({ canWork: true });

      await ok(await api.post(mo(made, "/prepare")));
      expect(namesIn(await draftOf(made))).toEqual(kept(made));
      expect((await visitOf(made)).assigned_sd_id).toBeNull();

      await ok(
        await api.put(mo(made, "/plan"), { data: { plan: "Reports read", source: "typed" } }),
      );
      await ok(await api.put(mo(made, "/rx-text/notes"), { data: { text: "Walk daily" } }));
      await ok(
        await api.put(mo(made, "/rx-parameters"), {
          data: { rows: [{ key: "weight", value: "80" }] },
        }),
      );
      await ok(
        await api.put(mo(made, "/suggestions/next_visit"), { data: { value: nextVisit() } }),
      );
      await ok(
        await api.post(mo(made, "/prescription/items"), {
          data: { medicineName: "ADDED LAB", dose: "5 mg", frequency: "OD", changeType: "new" },
        }),
      );
    } finally {
      await api.dispose();
    }
    expect(namesIn(await draftOf(made))).toEqual(["ADDED LAB", ...kept(made)]);
    const after = await visitOf(made);
    expect(after).toEqual({ ...before, assigned_sd_id: USERS.admin.id });
  });

  test("2. the prescription can be finalized before the patient comes back", async () => {
    const made = await place("Fin", "ready_for_doctor", { results: "ready" });
    const api = await apiAs("admin");
    try {
      await ok(await api.post(mo(made, "/prepare")));
      await ok(
        await api.put(mo(made, "/suggestions/next_visit"), { data: { value: nextVisit() } }),
      );
      await ok(await api.post(mo(made, "/close"), { data: {} }));
    } finally {
      await api.dispose();
    }
    expect((await visitOf(made)).current_status).toBe("rx_pending");
    const { rows } = await query(
      `SELECT name FROM medications WHERE patient_id = $1 AND is_active ORDER BY name`,
      [made.patient],
    );
    expect(rows.map((r) => r.name)).toEqual(kept(made));
  });

  test("3. a weight typed before vitals leaves the patient in the vitals queue", async () => {
    const made = await place("Vit", "vitals_pending");
    const api = await apiAs("admin");
    try {
      await ok(await api.post(mo(made, "/prepare")));
      await ok(
        await api.put(mo(made, "/rx-parameters"), {
          data: { rows: [{ key: "weight", value: "71" }] },
        }),
      );
      const queue = await ok(await api.get("/api/giniflow/stations/vitals/queue"));
      expect(JSON.stringify(queue)).toContain(made.visit);
    } finally {
      await api.dispose();
    }
    expect((await visitOf(made)).current_status).toBe("vitals_pending");
  });

  test("4. the station refuses once the doctor has them, once finalized, and for a second SD", async () => {
    const room = await place("Room", "with_doctor");
    const done = await place("Done", "rx_pending");
    const held = await place("Held", "ready_for_doctor", { sdId: CONSULTANTS.rahul.id });
    const api = await apiAs("admin");
    try {
      for (const made of [room, done]) {
        expect((await api.post(mo(made, "/prepare"))).status()).toBe(409);
        const plan = await api.put(mo(made, "/suggestions/advice"), { data: { value: "Walk" } });
        expect(plan.status()).toBe(409);
        const table = await api.put(mo(made, "/rx-parameters"), {
          data: { rows: [{ key: "weight", value: "70" }] },
        });
        expect(table.status()).toBe(409);
        expect((await api.post(mo(made, "/close"), { data: {} })).status()).toBe(409);
        expect((await visitOf(made)).assigned_sd_id).toBeNull();
      }
      expect((await api.post(mo(held, "/prepare"))).status()).toBe(409);
      await ok(await api.post(mo(held, "/takeover")));
      await ok(await api.post(mo(held, "/prepare")));
      expect((await visitOf(held)).current_status).toBe("ready_for_doctor");
    } finally {
      await api.dispose();
    }
  });

  test("5. on a two-doctor visit the Chief's side closes when the Chief is done", async () => {
    const made = await place("Pair", "ready_for_doctor", { doctorId: CONSULTANTS.rahul.id });
    await query(
      `INSERT INTO giniflow_visit_consults (visit_id, side, doctor_id, status)
       VALUES ($1, 'chief', $2, 'waiting'), ($1, 'sd', $3, 'waiting')`,
      [made.visit, CONSULTANTS.banshali.id, CONSULTANTS.rahul.id],
    );
    const api = await apiAs("admin");
    try {
      expect(await ok(await api.get(mo(made)))).toMatchObject({ canWork: true, canCallIn: true });
      await query(
        `UPDATE giniflow_visit_consults SET status = 'done' WHERE visit_id = $1 AND side = 'chief'`,
        [made.visit],
      );
      expect(await ok(await api.get(mo(made)))).toMatchObject({ canWork: false });
      expect((await api.post(mo(made, "/prepare"))).status()).toBe(409);
    } finally {
      await api.dispose();
    }
  });

  test("6. an untouched draft follows the chart, an edited one is left alone", async () => {
    const made = await place("Seed", "sd_pending", { doctorId: CONSULTANTS.rahul.id });
    await seedDraftFromRegimen(made.visit, getPool());
    await query(
      `UPDATE medications SET dose = '850 mg' WHERE patient_id = $1 AND name LIKE 'KEEP ONE%'`,
      [made.patient],
    );
    await query(
      `UPDATE medications SET is_active = false WHERE patient_id = $1 AND name LIKE 'KEEP TWO%'`,
      [made.patient],
    );
    await addToChart(made.patient, "NEW ON CHART");
    await seedDraftFromRegimen(made.visit, getPool());
    expect(await draftOf(made)).toEqual([
      { medicine_name: "KEEP ONE Seed", dose: "850 mg" },
      { medicine_name: "NEW ON CHART", dose: "500 mg" },
    ]);

    await query(`DELETE FROM giniflow_rx_items WHERE visit_id = $1 AND medicine_name LIKE 'NEW%'`, [
      made.visit,
    ]);
    await seedDraftFromRegimen(made.visit, getPool());
    expect(namesIn(await draftOf(made))).toEqual(["KEEP ONE Seed"]);

    await query(
      `UPDATE giniflow_rx_items SET dose = '1 g', change_type = 'changed', updated_at = clock_timestamp()
        WHERE visit_id = $1`,
      [made.visit],
    );
    await addToChart(made.patient, "LATER ON CHART");
    await seedDraftFromRegimen(made.visit, getPool());
    expect(await draftOf(made)).toEqual([{ medicine_name: "KEEP ONE Seed", dose: "1 g" }]);
  });

  test("7. MO screen: opens without calling in, keeps typed text when results land, then calls in", async ({
    page,
  }, info) => {
    const made = await place("Type", "sd_pending", { lab: "processing" });
    await loginAs(page, "admin");
    await gotoReady(page, "/giniflow/station/mo", () => page.getByText(`P4 Type ${tag}`).first());
    await page
      .locator(".mo-row")
      .filter({ hasText: `P4 Type ${tag}` })
      .click();
    await expect(page.locator(".pt-away")).toContainText("tests still in progress");
    await expect(page.locator(".mo-rx").getByText("KEEP ONE Type").first()).toBeVisible();
    await page.screenshot({ path: info.outputPath("mo-away.png"), fullPage: true });

    const plan = page
      .locator(".mo-detail textarea.mo-plan, .mo-detail textarea")
      .filter({ visible: true });
    const box = page.getByRole("textbox", { name: /plan/i }).first();
    const field = (await box.count()) ? box : plan.first();
    await field.fill("Typed while at the lab");
    await query(`UPDATE giniflow_lab_orders SET sample_status = 'uploaded' WHERE visit_id = $1`, [
      made.visit,
    ]);
    await query(`UPDATE giniflow_visits SET results_status = 'ready' WHERE id = $1`, [made.visit]);
    await expect
      .poll(async () => {
        const row = await query(`SELECT plan FROM giniflow_sd_notes WHERE visit_id = $1`, [
          made.visit,
        ]);
        return row.rows[0]?.plan;
      })
      .toBe("Typed while at the lab");
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForTimeout(2500);
    expect((await visitOf(made)).current_status).toBe("sd_pending");
    await expect(field).toHaveValue("Typed while at the lab");

    await page.getByRole("button", { name: "Call in", exact: true }).click();
    await expect.poll(async () => (await visitOf(made)).current_status).toBe("with_sd");
    await expect(page.locator(".pt-away")).toHaveCount(0);
  });

  test("8. doctor screen: a pipeline patient's medicines load and an added one keeps them", async ({
    page,
  }, info) => {
    const made = await place("Doc", "sd_pending", { doctorId: CONSULTANTS.rahul.id });
    await loginAs(page, "rahul");
    await gotoReady(page, `/giniflow/station/doctor/${made.visit}`, () => page.locator(".pt-away"));
    await expect(page.locator("#s-rx").getByText("KEEP ONE Doc").first()).toBeVisible();
    await page.screenshot({ path: info.outputPath("doctor-away.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator(".pt-away")).toBeVisible();
    await page.screenshot({ path: info.outputPath("doctor-away-phone.png") });

    const own = await apiAs("rahul");
    const other = await apiAs("beant");
    try {
      await ok(
        await own.post(doctor(made, "/prescription/items"), {
          data: { medicineName: "ADDED DOC", dose: "5 mg", frequency: "OD", changeType: "new" },
        }),
      );
      await ok(await own.post(doctor(made, "/prescription/seed")));
      expect((await other.post(doctor(made, "/prescription/seed"))).status()).toBe(403);
    } finally {
      await own.dispose();
      await other.dispose();
    }
    expect(namesIn(await draftOf(made))).toEqual(["ADDED DOC", ...kept(made)]);
    expect((await visitOf(made)).current_status).toBe("sd_pending");
  });
});

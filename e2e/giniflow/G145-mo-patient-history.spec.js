import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { test, expect, request } from "@playwright/test";
import { query, one } from "../helpers/db.mjs";
import { anonymousApi, apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import { openFreshCopy, readMigration, lockdownOf, REFUSED } from "../helpers/migration.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { API_URL, e2eValues } from "../setup/testEnv.mjs";
import { CONSULTANTS, PIN, USERS } from "../fixtures/data.mjs";
import { validatePatientSql } from "../../server/services/agent/sqlGuard.js";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const TABLE = "patient_mo_history_versions";
const RX_MO = { id: 9877, name: "Dr E2E History MO", short_name: "Dr HistMO" };
const istDay = (offset = 0) =>
  new Date(Date.now() + 330 * 60 * 1000 + offset * 86_400_000).toISOString().slice(0, 10);

const patients = [];
const newPatient = async () => {
  const patient = await buildPatient();
  patients.push(patient.id);
  return patient;
};

const path = (patientId) => `/api/patients/${patientId}/mo-history`;
const save = (api, patientId, body, baseVersionId) =>
  api.post(path(patientId), { data: { body, baseVersionId } });

const rxMoApi = async () => {
  await query(
    `INSERT INTO doctors (id, name, short_name, role, pin, is_active, assists_doctor_id)
     VALUES ($1, $2, $3, 'rx_mo', $4, TRUE, $5)
     ON CONFLICT (id) DO UPDATE SET role = 'rx_mo', is_active = TRUE, pin = $4,
       assists_doctor_id = $5`,
    [RX_MO.id, RX_MO.name, RX_MO.short_name, PIN, CONSULTANTS.rahul.id],
  );
  const context = await request.newContext({ baseURL: API_URL });
  const login = await (
    await context.post("/api/auth/login", { data: { doctor_id: RX_MO.id, pin: PIN } })
  ).json();
  await context.dispose();
  return request.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { Authorization: `Bearer ${login.access_token}` },
  });
};

const patientApi = async (patient) => {
  const jti = crypto.randomBytes(16).toString("hex");
  const token = jwt.sign(
    { kind: "patient", db: "hospital", patient_id: patient.id, name: patient.name, jti },
    e2eValues().JWT_SECRET,
    { expiresIn: "10m" },
  );
  await query(
    `INSERT INTO auth_sessions (kind, patient_db, patient_ref, token, expires_at)
     VALUES ('patient', 'hospital', $1, $2, NOW() + interval '10 minutes')`,
    [String(patient.id), jti],
  );
  return request.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { Authorization: `Bearer ${token}` },
  });
};

test.afterAll(async () => {
  await query(`DELETE FROM giniflow_visits WHERE patient_id = ANY($1)`, [patients]);
  await query(`DELETE FROM patients WHERE id = ANY($1)`, [patients]);
  await query(`UPDATE doctors SET is_active = FALSE WHERE id = $1`, [RX_MO.id]);
});

test.describe.serial("G145 patient history API keeps every version", () => {
  test("1. each changed save adds a version and the latest comes first", async () => {
    const patient = await newPatient();
    const api = await apiAs("admin");

    const empty = await (await api.get(path(patient.id))).json();
    expect(empty).toEqual({ ready: true, versions: [] });

    const first = await save(api, patient.id, "  Diabetes since 2012  ", 0);
    expect(first.status()).toBe(200);
    const [v1] = (await first.json()).versions;
    expect(v1).toMatchObject({
      versionNo: 1,
      body: "Diabetes since 2012",
      authorName: USERS.admin.name,
    });

    const second = await save(api, patient.id, "Diabetes since 2012\nStent 2025", v1.id);
    const { versions } = await second.json();
    expect(versions.map((v) => [v.versionNo, v.body])).toEqual([
      [2, "Diabetes since 2012\nStent 2025"],
      [1, "Diabetes since 2012"],
    ]);

    const audit = await query(
      `SELECT details FROM audit_log
        WHERE action = 'patient_history.save' AND entity_id = $1 ORDER BY id`,
      [patient.id],
    );
    expect(audit.rows).toHaveLength(2);
    expect(JSON.stringify(audit.rows)).not.toContain("Diabetes");
    await api.dispose();
  });

  test("2. unchanged text adds nothing and an outdated save is refused", async () => {
    const patient = await newPatient();
    const api = await apiAs("admin");
    const [v1] = (await (await save(api, patient.id, "Asthma", 0)).json()).versions;

    const repeat = await save(api, patient.id, "Asthma", 0);
    expect(repeat.status()).toBe(200);
    expect((await repeat.json()).versions).toHaveLength(1);

    await save(api, patient.id, "Asthma, inhaler", v1.id);
    const stale = await save(api, patient.id, "Asthma, tablets", v1.id);
    expect(stale.status()).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "mo_history_stale" });
    expect((await (await api.get(path(patient.id))).json()).versions).toHaveLength(2);

    const blank = await save(api, patient.id, "   \n ", 0);
    expect(blank.status()).toBe(400);
    const long = await save(api, patient.id, "a".repeat(10001), 0);
    expect(long.status()).toBe(400);
    const missing = await save(api, 2147480000, "Nobody", 0);
    expect(missing.status()).toBe(404);
    await api.dispose();
  });

  test("3. two saves at once leave one winner", async () => {
    const patient = await newPatient();
    const api = await apiAs("admin");
    const statuses = await Promise.all(
      ["First writer", "Second writer"].map(async (text) =>
        (await save(api, patient.id, text, 0)).status(),
      ),
    );
    expect(statuses.sort()).toEqual([200, 409]);
    await api.dispose();
  });

  test("4. only internal staff with the right access can read or write", async () => {
    const patient = await newPatient();

    for (const role of ["coordinator", "banshali"]) {
      const api = await apiAs(role);
      const latest = (await (await api.get(path(patient.id))).json()).versions[0];
      const written = await save(api, patient.id, `Written by ${role}`, latest?.id ?? 0);
      expect(written.status(), role).toBe(200);
      await api.dispose();
    }
    for (const role of ["nurse", "lab", "pharmacy", "reception"]) {
      const api = await apiAs(role);
      expect((await api.get(path(patient.id))).status(), role).toBe(200);
      expect((await save(api, patient.id, "No", 0)).status(), role).toBe(403);
      await api.dispose();
    }
    for (const role of ["obt_one", "care_coordinator", "auditor"]) {
      const api = await apiAs(role);
      expect((await api.get(path(patient.id))).status(), role).toBe(403);
      expect((await save(api, patient.id, "No", 0)).status(), role).toBe(403);
      await api.dispose();
    }
    for (const api of [await patientApi(patient), await anonymousApi()]) {
      expect([401, 403]).toContain((await api.get(path(patient.id))).status());
      expect([401, 403]).toContain((await save(api, patient.id, "No", 0)).status());
      await api.dispose();
    }
  });

  test("5. an Rx MO reads assigned patients and writes only for today's", async () => {
    const mo = await rxMoApi();
    const today = await newPatient();
    const earlier = await newPatient();
    const unassigned = await newPatient();
    for (const [patient, day] of [
      [today, istDay()],
      [earlier, istDay(-3)],
    ]) {
      await query(
        `INSERT INTO giniflow_visits (patient_id, visit_date, current_status, rx_mo_id)
         VALUES ($1, $2::date, 'vitals_done', $3)`,
        [patient.id, day, RX_MO.id],
      );
    }

    expect((await save(mo, today.id, "Assigned today", 0)).status()).toBe(200);
    expect((await mo.get(path(earlier.id))).status()).toBe(200);
    expect((await save(mo, earlier.id, "Old visit", 0)).status()).toBe(403);
    expect((await mo.get(path(unassigned.id))).status()).toBe(403);
    await mo.dispose();
  });

  test("6. saved versions cannot be rewritten, and follow the patient record", async () => {
    const kept = await newPatient();
    const duplicate = await newPatient();
    const api = await apiAs("admin");
    await save(api, kept.id, "Kept chart", 0);
    await save(api, duplicate.id, "Duplicate chart", 0);

    for (const statement of [
      `UPDATE ${TABLE} SET body = 'changed' WHERE patient_id = $1`,
      `DELETE FROM ${TABLE} WHERE patient_id = $1`,
    ]) {
      await expect(query(statement, [kept.id])).rejects.toMatchObject({
        code: REFUSED.appendOnly,
      });
    }

    await query(`UPDATE ${TABLE} SET patient_id = $2 WHERE patient_id = $1`, [
      duplicate.id,
      kept.id,
    ]);
    const merged = (await (await api.get(path(kept.id))).json()).versions;
    expect(merged.map((v) => v.versionNo)).toEqual([2, 1]);

    await query(`DELETE FROM patients WHERE id = $1`, [kept.id]);
    const left = await one(`SELECT COUNT(*)::int AS n FROM ${TABLE} WHERE patient_id = $1`, [
      kept.id,
    ]);
    expect(left.n).toBe(0);
    await api.dispose();
  });

  test("7. the migration can run twice and the table is closed to outsiders", async () => {
    const sql = readMigration("2027-02-11_patient_mo_history.sql");
    const copy = await openFreshCopy(sql);
    try {
      const { rls, publicGrants } = await lockdownOf(copy.client, [TABLE]);
      expect(rls).toEqual([{ relname: TABLE, relrowsecurity: true, relforcerowsecurity: true }]);
      expect(publicGrants).toEqual([]);
    } finally {
      await copy.close();
    }
  });

  test("8. the patient-facing AI agent cannot query it", () => {
    for (const sql of [
      `SELECT body FROM ${TABLE} WHERE patient_id = $1`,
      `SELECT h.body FROM consultations c, ${TABLE} h WHERE c.patient_id = $1`,
    ]) {
      expect(validatePatientSql(sql), sql).toMatchObject({ ok: false });
    }
  });
});

test.describe.serial("G145 patient history on the staff screens", () => {
  const tag = newTag();
  let ids;
  let made;
  let other;
  const name = `P4 Hx ${tag}`;
  const history = (page) => page.locator("#s-patient-history");
  const latest = (page) =>
    history(page).locator(":scope > .pat-history__text, .scb > .pat-history__text");

  const ready = async (visit) => {
    await query(`UPDATE giniflow_visits SET current_status = 'vitals_done' WHERE id = $1`, [visit]);
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
       VALUES ($1, 'checked_in', 'reception', NOW() - interval '20 minutes'),
              ($1, 'vitals_done', 'vitals', NOW() - interval '5 minutes')`,
      [visit],
    );
  };

  const openStation = async (page) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/giniflow/station/mo", () => page.getByText(name).first());
    await page.getByText(name).first().click();
  };

  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "Hx", { healthray: false });
    other = await extraVisit(ids, "HxOther", { healthray: false });
    await ready(made.visit);
    await ready(other.visit);
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("1. the MO adds the history, changes it and can read the earlier one", async ({ page }) => {
    await openStation(page);

    await expect(history(page)).toContainText("No history recorded yet");
    await history(page).getByRole("button", { name: "Add history" }).click();
    await expect(history(page).getByRole("button", { name: "Save history" })).toBeDisabled();
    await history(page).getByRole("textbox").fill("Diabetic since 2012");
    await history(page).getByRole("button", { name: "Save history" }).click();
    await expect(page.locator(".toast")).toContainText("History saved");
    await expect(latest(page)).toHaveText("Diabetic since 2012");

    await history(page).getByRole("button", { name: "Edit history" }).click();
    await expect(history(page).getByRole("textbox")).toHaveValue("Diabetic since 2012");
    await history(page).getByRole("textbox").fill("Diabetic since 2012\nStent in 2025");
    await history(page).getByRole("button", { name: "Save history" }).click();
    await expect(history(page)).toContainText("Version 2 ·");
    await expect(latest(page)).toHaveText("Diabetic since 2012\nStent in 2025");

    await history(page).getByText("Earlier versions (1)").click();
    await expect(history(page).locator(".pat-history__list")).toContainText("Version 1 ·");
    await expect(history(page).locator(".pat-history__list")).toContainText("Diabetic since 2012");
  });

  test("2. unsaved typing survives a patient switch and is warned about", async ({ page }) => {
    await openStation(page);
    await history(page).getByRole("button", { name: "Edit history" }).click();
    await history(page).getByRole("textbox").fill("Half typed history");

    await page.getByText(`P4 HxOther ${tag}`).first().click();
    await expect(history(page)).toContainText("No history recorded yet");
    await page.getByText(name).first().click();
    await expect(history(page).getByRole("textbox")).toHaveValue("Half typed history");

    await page.locator(".mo-plan").fill("Review in a month");
    await page.getByRole("button", { name: "Ready for the doctor" }).click();
    const dialog = page.getByRole("dialog", { name: "Hand over without saving the history?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();

    await history(page).getByRole("button", { name: "Cancel" }).click();
    await expect(history(page).getByRole("textbox")).toHaveCount(0);
  });

  test("3. a newer save by someone else is shown before anything is saved over it", async ({
    page,
  }) => {
    await openStation(page);
    await history(page).getByRole("button", { name: "Edit history" }).click();
    await history(page).getByRole("textbox").fill("My change");

    const api = await apiAs("coordinator");
    const current = (await (await api.get(path(made.patient))).json()).versions[0];
    await save(api, made.patient, "Their change", current.id);
    await api.dispose();

    await history(page).getByRole("button", { name: "Save history" }).click();
    await expect(history(page)).toContainText("A newer version was saved");
    await expect(latest(page)).toHaveText("Their change");
    await expect(history(page).getByRole("textbox")).toHaveValue("My change");
    await expect(history(page).getByRole("button", { name: "Save history" })).toBeDisabled();

    await history(page)
      .getByRole("button", { name: /I have checked it/ })
      .click();
    await history(page).getByRole("button", { name: "Save history" }).click();
    await expect(latest(page)).toHaveText("My change");
    await expect(history(page)).toContainText("Version 4 ·");
  });

  test("4. the next visit starts from the latest version", async ({ page }) => {
    await query(`UPDATE giniflow_visits SET visit_date = visit_date - 7 WHERE id = $1`, [
      made.visit,
    ]);
    const next = await one(
      `INSERT INTO giniflow_visits (patient_id, visit_date, assigned_doctor_id)
       VALUES ($1, $2::date, $3) RETURNING id`,
      [made.patient, ids.day, CONSULTANTS.banshali.id],
    );
    await ready(next.id);
    made.visit = next.id;

    await openStation(page);
    await expect(latest(page)).toHaveText("My change");
    await expect(history(page)).toContainText("Earlier versions (3)");
  });

  test("5. the doctor and the Scribe visit page read it without editing", async ({ page }) => {
    await loginAs(page, "admin");
    await gotoReady(page, `/giniflow/station/doctor/${made.visit}`, () => latest(page));
    await expect(latest(page)).toHaveText("My change");
    await expect(history(page).getByRole("button")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Patient history" })).toBeVisible();

    await gotoReady(page, `/visit?patient=${made.patient}&tab=history`, () => latest(page));
    await expect(latest(page)).toHaveText("My change");
    await expect(history(page).getByRole("button")).toHaveCount(0);
    await history(page).getByText("Earlier versions (3)").click();
    await expect(history(page).locator(".pat-history__list li")).toHaveCount(3);
  });
});

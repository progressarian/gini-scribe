import { test, expect, request } from "@playwright/test";
import { query, one } from "../helpers/db.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { CONSULTANTS, PIN } from "../fixtures/data.mjs";
import { API_URL } from "../setup/testEnv.mjs";

const chief = CONSULTANTS.banshali;
const MO = { id: 9877, name: "Dr E2E Station MO", short_name: "Dr StationMO" };
const patients = [];

const istDay = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);

const chiefVisit = async (rxMoId) => {
  const patient = await buildPatient();
  patients.push(patient.id);
  const appt = await one(
    `INSERT INTO appointments (patient_id, patient_name, appointment_date, doctor_name, doctor_id, visit_type, status)
     VALUES ($1, $2, $3::date, $4, $5, 'Follow-Up', 'checkedin') RETURNING id`,
    [patient.id, patient.name, istDay(), chief.name, chief.id],
  );
  const visit = await one(
    `INSERT INTO giniflow_visits (patient_id, visit_date, appointment_id, current_status, assigned_doctor_id, assigned_sd_id, rx_mo_id)
     VALUES ($1, $2::date, $3, 'with_sd', $4, $4, $5) RETURNING id`,
    [patient.id, istDay(), appt.id, chief.id, rxMoId],
  );
  return { patient, visit: visit.id };
};

test.describe
  .serial("V06 the Chief's Rx MO opens the MO station page without refused calls", () => {
  let session;
  let api;
  let chiefFlag;

  test.beforeAll(async () => {
    chiefFlag = (await one(`SELECT is_chief FROM doctors WHERE id = $1`, [chief.id])).is_chief;
    await query(`UPDATE doctors SET is_chief = TRUE WHERE id = $1`, [chief.id]);
    await query(
      `INSERT INTO doctors (id, name, short_name, role, pin, is_active, assists_doctor_id)
       VALUES ($1, $2, $3, 'rx_mo', $4, TRUE, $5)
       ON CONFLICT (id) DO UPDATE SET name = $2, short_name = $3, role = 'rx_mo', is_active = TRUE,
         pin = $4, assists_doctor_id = $5`,
      [MO.id, MO.name, MO.short_name, PIN, chief.id],
    );
    const ctx = await request.newContext({ baseURL: API_URL });
    session = await (
      await ctx.post("/api/auth/login", { data: { doctor_id: MO.id, pin: PIN } })
    ).json();
    await ctx.dispose();
    api = await request.newContext({
      baseURL: API_URL,
      extraHTTPHeaders: { Authorization: `Bearer ${session.access_token}` },
    });
  });

  test.afterAll(async () => {
    const visits = `(SELECT id FROM giniflow_visits WHERE patient_id = ANY($1))`;
    await query(`DELETE FROM giniflow_visit_events WHERE visit_id IN ${visits}`, [patients]);
    await query(`DELETE FROM giniflow_visit_steps WHERE visit_id IN ${visits}`, [patients]);
    await query(`DELETE FROM giniflow_plan_suggestions WHERE visit_id IN ${visits}`, [patients]);
    await query(`DELETE FROM giniflow_visits WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM appointments WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM patients WHERE id = ANY($1)`, [patients]);
    await query(`UPDATE doctors SET is_chief = $2 WHERE id = $1`, [chief.id, chiefFlag ?? false]);
    await query(`UPDATE doctors SET is_active = FALSE WHERE id = $1`, [MO.id]);
    await api?.dispose();
  });

  test("1. the page loads its patient with no call refused", async ({ page }) => {
    const v = await chiefVisit(MO.id);
    await page.addInitScript(
      ([token, refresh]) => {
        window.localStorage.setItem("gini_auth_token", token);
        window.localStorage.setItem("gini_refresh_token", refresh);
      },
      [session.access_token, session.refresh_token],
    );
    const refused = [];
    page.on("response", (r) => {
      if (r.status() === 403 && r.url().includes("/api/")) refused.push(new URL(r.url()).pathname);
    });
    const detail = page.waitForResponse(
      (r) => r.url().endsWith(`/api/giniflow/stations/mo/${v.visit}`) && r.ok(),
    );
    await page.goto(`/giniflow/station/mo?visit=${v.visit}`);
    await detail;
    await expect(page.getByText(v.patient.name).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect([...new Set(refused)]).toEqual([]);
  });

  test("2. the notification bell reads and marks the MO's own notifications", async () => {
    const list = await api.get("/api/notifications?limit=30");
    expect(list.status()).toBe(200);
    expect(Array.isArray((await list.json()).rows)).toBe(true);
    expect((await api.post("/api/notifications/read", { data: { all: true } })).status()).not.toBe(
      403,
    );
  });

  test("3. a Chief visit not assigned to this MO is still refused", async () => {
    const v = await chiefVisit(null);
    const res = await api.get(`/api/giniflow/stations/mo/${v.visit}`);
    expect(res.status()).toBe(403);
    expect((await res.json()).code).toBe("not_assisted_patient");
  });
});

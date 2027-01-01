import { test, expect, request } from "@playwright/test";
import { query, one } from "../helpers/db.mjs";
import { apiAs } from "../helpers/auth.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { CONSULTANTS, PIN } from "../fixtures/data.mjs";
import { API_URL } from "../setup/testEnv.mjs";

const chief = CONSULTANTS.banshali;
const consultant = CONSULTANTS.rahul;
const MO = { id: 9878, name: "Dr E2E Pair MO", short_name: "Dr PairMO" };
const MEDICINES = ["G238 ONE", "G238 TWO", "G238 THREE"];
const patients = [];

const istDay = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);

const consultRow = (visit, side, doctor, status) =>
  one(
    `INSERT INTO giniflow_visit_consults (visit_id, side, doctor_id, status)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [visit, side, doctor.id, status],
  );

const medicinesFor = async (visit, consultId) => {
  const ids = [];
  for (const [i, name] of MEDICINES.entries()) {
    const row = await one(
      `INSERT INTO giniflow_rx_items (visit_id, consult_id, medicine_name, dose, frequency, change_type, sort_order)
       VALUES ($1, $2, $3, '5 mg', 'OD', 'continued', $4) RETURNING id`,
      [visit, consultId, name, i + 1],
    );
    ids.push(row.id);
  }
  return ids;
};

const visitFor = async ({ pair = true, status = "with_sd" } = {}) => {
  const patient = await buildPatient();
  patients.push(patient.id);
  const appt = await one(
    `INSERT INTO appointments (patient_id, patient_name, appointment_date, doctor_name, doctor_id, visit_type, status)
     VALUES ($1, $2, $3::date, $4, $5, 'Follow-Up', 'checkedin') RETURNING id`,
    [patient.id, patient.name, istDay(), chief.name, chief.id],
  );
  const { id: visit } = await one(
    `INSERT INTO giniflow_visits (patient_id, visit_date, appointment_id, current_status, assigned_doctor_id, assigned_sd_id, rx_mo_id)
     VALUES ($1, $2::date, $3, $4, $5, $6, $7) RETURNING id`,
    [patient.id, istDay(), appt.id, status, pair ? consultant.id : chief.id, chief.id, MO.id],
  );
  if (!pair) return { patient, visit, own: await medicinesFor(visit, null) };
  const chiefConsult = await consultRow(visit, "chief", chief, "in_room");
  const otherConsult = await consultRow(visit, "sd", consultant, "waiting");
  return {
    patient,
    visit,
    chiefConsult: chiefConsult.id,
    own: await medicinesFor(visit, chiefConsult.id),
    other: await medicinesFor(visit, otherConsult.id),
  };
};

const orderOf = async (ids) =>
  (
    await query(`SELECT id FROM giniflow_rx_items WHERE id = ANY($1::uuid[]) ORDER BY sort_order`, [
      ids,
    ])
  ).rows.map((r) => r.id);

const item = (id, action = "") =>
  `/api/giniflow/stations/mo/prescription/items/${id}${action && `/${action}`}`;

const allowed = async (response) =>
  expect(response.status(), `${response.url()} ${await response.text()}`).toBe(200);

test.describe.serial("G238 the Chief's prescription on a two-doctor visit", () => {
  let session;
  let mo;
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
    mo = await request.newContext({
      baseURL: API_URL,
      extraHTTPHeaders: { Authorization: `Bearer ${session.access_token}` },
    });
  });

  test.afterAll(async () => {
    const visits = `(SELECT id FROM giniflow_visits WHERE patient_id = ANY($1))`;
    for (const table of [
      "giniflow_rx_items",
      "giniflow_visit_events",
      "giniflow_visit_steps",
      "giniflow_plan_suggestions",
      "giniflow_sd_notes",
      "giniflow_visit_consults",
    ])
      await query(`DELETE FROM ${table} WHERE visit_id IN ${visits}`, [patients]);
    for (const table of ["giniflow_visits", "appointments"])
      await query(`DELETE FROM ${table} WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM patients WHERE id = ANY($1)`, [patients]);
    await query(`UPDATE doctors SET is_chief = $2 WHERE id = $1`, [chief.id, chiefFlag ?? false]);
    await query(`UPDATE doctors SET is_active = FALSE WHERE id = $1`, [MO.id]);
    await mo?.dispose();
  });

  test("1. the Chief's prescription MO makes every change on the draft", async () => {
    const v = await visitFor();
    const [one_, two, three] = v.own;
    await allowed(await mo.post(item(three, "move"), { data: { toItemId: one_ } }));
    expect(await orderOf(v.own)).toEqual([three, one_, two]);
    expect(await orderOf(v.other)).toEqual(v.other);

    await allowed(await mo.patch(item(one_), { data: { dose: "10 mg" } }));
    await allowed(await mo.post(item(two, "pause"), { data: { until: "date", weeks: 2 } }));
    await allowed(await mo.post(item(two, "resume")));
    await allowed(await mo.post(item(two, "stop"), { data: { reason: "Not needed" } }));
    await allowed(await mo.delete(item(three, "permanent")));
    await allowed(await mo.post(`/api/giniflow/stations/mo/${v.visit}/prescription/order/reset`));
    await allowed(
      await mo.post(`/api/giniflow/stations/mo/${v.visit}/prescription/parse`, {
        data: { text: "Tab Metformin 500 mg BD" },
      }),
    );
    await query(`UPDATE giniflow_rx_items SET approval_status = 'pending' WHERE id = $1`, [one_]);
    await allowed(await mo.post(item(one_, "decide"), { data: { status: "approved" } }));
  });

  test("2. the other doctor's medicines stay closed to the MO, by either station", async () => {
    const v = await visitFor();
    for (const station of ["mo", "doctor"]) {
      const res = await mo.post(
        `/api/giniflow/stations/${station}/prescription/items/${v.other[2]}/move`,
        { data: { toItemId: v.other[0] } },
      );
      expect(res.status()).toBe(403);
      expect((await res.json()).code).toBe("other_doctor_consult");
    }
    expect(await orderOf(v.other)).toEqual(v.other);
  });

  test("3. the Chief may change the draft; the other consultant and another Chief may not", async () => {
    const v = await visitFor();
    const move = { data: { toItemId: v.own[0] } };
    for (const user of ["rahul", "beant"]) {
      const api = await apiAs(user);
      expect((await api.post(item(v.own[2], "move"), move)).status(), user).toBe(403);
      await api.dispose();
    }
    const api = await apiAs("banshali");
    await allowed(await api.post(item(v.own[2], "move"), move));
    await api.dispose();
  });

  test("4. once the Chief has finished, rows need Edit medicines again", async () => {
    const v = await visitFor();
    await query(
      `UPDATE giniflow_visit_consults
          SET status = 'done', finalized_at = NOW(), finalized_source = 'scribe' WHERE id = $1`,
      [v.chiefConsult],
    );
    const res = await mo.post(item(v.own[2], "move"), { data: { toItemId: v.own[0] } });
    expect(res.status()).toBe(403);
    expect((await res.json()).error).toMatch(/Edit medicines/);
    expect(await orderOf(v.own)).toEqual(v.own);
  });

  test("5. a visit with one doctor still works", async () => {
    const v = await visitFor({ pair: false });
    await allowed(await mo.post(item(v.own[2], "move"), { data: { toItemId: v.own[0] } }));
    expect(await orderOf(v.own)).toEqual([v.own[2], v.own[0], v.own[1]]);
  });

  test("6. on screen: the MO moves a medicine and nothing is refused", async ({ page }) => {
    const v = await visitFor();
    const refused = [];
    page.on("response", (r) => {
      if (r.status() === 403) refused.push(r.url());
    });
    await page.addInitScript(
      ([token, refresh, doctor]) => {
        localStorage.setItem("gini_auth_token", token);
        if (refresh) localStorage.setItem("gini_refresh_token", refresh);
        localStorage.setItem("gini_doctor", JSON.stringify(doctor));
      },
      [session.access_token, session.refresh_token, session.doctor],
    );
    await page.goto(`/giniflow/station/mo?visit=${v.visit}`);
    const moved = page.waitForResponse((r) => r.url().endsWith("/move"));
    await page.getByRole("button", { name: "Move G238 THREE up" }).click();
    const response = await moved;
    expect(response.url()).toContain("/stations/mo/");
    expect(response.status()).toBe(200);
    await expect.poll(() => orderOf(v.own)).toEqual([v.own[0], v.own[2], v.own[1]]);
    expect(refused).toEqual([]);
  });
});

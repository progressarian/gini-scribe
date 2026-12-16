import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs } from "../helpers/auth.mjs";
import { USERS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const RX = "/api/giniflow/stations/rx";
const tag = newTag();
let ids;
let admin;
let nurse;
let visit;

const read = async (api, path) => {
  const res = await api.get(`${RX}/${path}`);
  expect(res.status()).toBe(200);
  return res.json();
};

const doneRow = async (api) =>
  (await read(api, "queue")).explained.find((r) => r.visitId === visit);

test.describe.serial("G167 Rx desk shows an admin who marked a prescription explained", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    admin = await apiAs("admin");
    nurse = await apiAs("nurse");
    visit = (await extraVisit(ids, "G167", { healthray: false })).visit;
    await query(
      `UPDATE giniflow_visits SET current_status = 'rx_pending', visit_date = $2::date WHERE id = $1`,
      [visit, ids.day],
    );
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role)
       VALUES ($1, 'checked_in', 'reception')`,
      [visit],
    );
    expect((await nurse.post(`${RX}/${visit}/start`)).status()).toBe(200);
    expect((await nurse.post(`${RX}/${visit}/explained`)).status()).toBe(200);
  });

  test.afterAll(async () => {
    await admin?.dispose();
    await nurse?.dispose();
    await tearDown(ids);
  });

  test("1. an admin sees the name and time in the list and on the opened patient", async () => {
    const row = await doneRow(admin);
    expect(row.explainedBy.name).toBe(USERS.nurse.name);
    expect(Math.abs(Date.now() - new Date(row.explainedBy.at))).toBeLessThan(5 * 60000);
    expect((await read(admin, visit)).explainedBy).toEqual(row.explainedBy);
  });

  test("2. other desk roles are not sent the name", async () => {
    const row = await doneRow(nurse);
    expect(row.explained).toBe(true);
    expect(row).not.toHaveProperty("explainedBy");
    expect(await read(nurse, visit)).not.toHaveProperty("explainedBy");
  });

  test("3. a mark with no staff member recorded still shows its time", async () => {
    await query(
      `UPDATE giniflow_visit_events SET actor_id = NULL
        WHERE visit_id = $1 AND meta->>'explained' = 'true'`,
      [visit],
    );
    const { explainedBy } = await doneRow(admin);
    expect(explainedBy.name).toBeNull();
    expect(explainedBy.at).toBeTruthy();
  });
});

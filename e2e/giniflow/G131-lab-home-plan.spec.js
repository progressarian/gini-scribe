import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { USERS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const shiftDay = (day, days) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

const tag = newTag();
let ids;
let home;
let plain;
let tomorrow;
const patients = [];
const name = () => `P4 LabHomeA ${tag}`;

const planFor = async (role, date) =>
  (await apiAs(role)).get("/api/giniflow/stations/lab/home-plan", {
    params: { date, q: `LabHome ${tag}` },
  });

const rowsOn = async (date) => {
  const res = await planFor("lab", date);
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()).rows;
};

const url = (id, action = "") =>
  `/api/giniflow/stations/lab/home-plan/${id}${action ? `/${action}` : ""}`;

test.describe.serial("G131 the collection room plans home collections a day ahead", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    tomorrow = shiftDay(ids.day, 1);
    home = await extraVisit(ids, "LabHomeA", { healthray: false });
    plain = await extraVisit(ids, "LabHomeB", { healthray: false });
    patients.push(home.patient, plain.patient);
    await query(
      `UPDATE appointments SET home_collection = TRUE, appointment_date = $2::date WHERE id = $1`,
      [home.appointment, tomorrow],
    );
    await query(`UPDATE appointments SET appointment_date = $2::date WHERE id = $1`, [
      plain.appointment,
      tomorrow,
    ]);
  });

  test.afterAll(async () => {
    await query(
      `DELETE FROM appointment_change_log WHERE appointment_id IN
         (SELECT id FROM appointments WHERE patient_id = ANY($1))`,
      [patients],
    );
    await tearDown(ids);
  });

  test("1. today's list holds tomorrow's home-collection appointments only", async () => {
    const rows = await rowsOn(ids.day);
    expect(rows.map((r) => r.id)).toEqual([home.appointment]);
    expect(rows[0].plan_date).toBe(tomorrow);
    expect(rows[0].sample).toBeNull();
  });

  test("2. roles without the collection room are refused, and history is admin-only", async () => {
    expect((await planFor("nurse", ids.day)).status()).toBe(403);
    const lab = await apiAs("lab");
    expect((await lab.get(url(home.appointment, "history"))).status()).toBe(403);
    const admin = await apiAs("admin");
    expect((await admin.get(url(home.appointment, "history"))).status()).toBe(200);
  });

  test("3. the patient's preferred date moves them, with who set it", async () => {
    const lab = await apiAs("lab");
    const later = shiftDay(ids.day, 3);
    const res = await lab.put(url(home.appointment, "collection-date"), { data: { date: later } });
    expect(res.status(), await res.text()).toBe(200);
    expect(await rowsOn(ids.day)).toEqual([]);
    const moved = await rowsOn(later);
    expect(moved[0].home_collection_date).toBe(later);
    expect(moved[0].home_collection_date_by).toBe(USERS.lab.short_name);
    await lab.put(url(home.appointment, "collection-date"), { data: { date: null } });
    expect((await rowsOn(ids.day)).map((r) => r.id)).toEqual([home.appointment]);
  });

  test("4. remark and address save; other fields and non-home bookings are refused", async () => {
    const lab = await apiAs("lab");
    const res = await lab.patch(url(home.appointment), {
      data: {
        home_collection_note: "Ring the bell twice, fasting sample",
        address: "House 12, Sector 70, Mohali 160071",
      },
    });
    expect(res.status(), await res.text()).toBe(200);
    const saved = await one(
      `SELECT a.home_collection_note, p.address
         FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = $1`,
      [home.appointment],
    );
    expect(saved).toEqual({
      home_collection_note: "Ring the bell twice, fasting sample",
      address: "House 12, Sector 70, Mohali 160071",
    });
    expect(
      (await lab.patch(url(home.appointment), { data: { preferred_date: tomorrow } })).status(),
    ).toBe(400);
    const notHome = await lab.put(url(plain.appointment, "refusal"), { data: { refused: true } });
    expect(notHome.status()).toBe(400);
  });

  test("5. a refusal blocks collection until it is withdrawn", async () => {
    const lab = await apiAs("lab");
    await lab.put(url(home.appointment, "refusal"), {
      data: { refused: true, reason: "Will come to GHM" },
    });
    let row = (await rowsOn(ids.day))[0];
    expect(row.home_collection_refusal_reason).toBe("Will come to GHM");
    expect(row.home_collection_refused_by).toBe(USERS.lab.short_name);
    const blocked = await lab.put(url(home.appointment, "collected"), {
      data: { collected: true },
    });
    expect(blocked.status()).toBe(409);
    await lab.put(url(home.appointment, "refusal"), { data: { refused: false } });
    row = (await rowsOn(ids.day))[0];
    expect(row.home_collection_refused_at).toBeNull();
  });

  test("6. a lab user collects and bills from the Home collection tab", async ({ page }) => {
    await loginAs(page, "lab");
    await gotoReady(
      page,
      "/giniflow/station/lab/collection?view=home",
      () => page.getByRole("table", { name: "Home collections" }),
      { timeout: 30000 },
    );
    await page.getByRole("searchbox", { name: "Search home collections" }).fill(`LabHome ${tag}`);
    const row = page.getByRole("row").filter({ hasText: name() });
    await expect(row).toContainText("Ring the bell twice, fasting sample");
    await expect(row).toContainText("Next day");
    await expect(page.getByRole("row").filter({ hasText: `P4 LabHomeB ${tag}` })).toHaveCount(0);

    await row.getByRole("button", { name: "🏠 Collect" }).click();
    await page.getByRole("button", { name: "🏠 Collected at home" }).click();
    await expect(row).toContainText("Collected");
    const collected = await one(`SELECT home_collected_by FROM appointments WHERE id = $1`, [
      home.appointment,
    ]);
    expect(collected.home_collected_by).toBe(USERS.lab.id);

    await row.getByRole("button", { name: "Create bill" }).click();
    await expect(page.getByRole("button", { name: "← Back to lab" })).toBeVisible();
    const visit = await one(
      `SELECT id FROM giniflow_visits WHERE patient_id = $1 AND visit_date = $2::date`,
      [home.patient, ids.day],
    );
    await expect(page).toHaveURL(new RegExp(`visit=${visit.id}`));
    await expect
      .poll(
        async () =>
          (await query(`SELECT status FROM bills WHERE visit_id = $1`, [visit.id])).rows.map(
            (b) => b.status,
          ),
        { timeout: 20000 },
      )
      .toEqual(["draft"]);
  });
});

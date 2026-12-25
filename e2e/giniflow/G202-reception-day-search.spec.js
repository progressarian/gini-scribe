import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { searchDayVisits } = await import("../../server/services/giniflow/board.js");

const db = getPool();
const number = String(crypto.randomInt(100000, 999999));
const made = [];
let day;

async function booked(name, fileNo, phone, status = "expected") {
  const patient = await one(
    `INSERT INTO patients (name, file_no, age, sex, phone) VALUES ($1, $2, 50, 'Male', $3)
     RETURNING id`,
    [`${name} ${number}x`, fileNo, phone],
  );
  const visit = await one(
    `INSERT INTO giniflow_visits (patient_id, visit_date, current_status)
     VALUES ($1, $2::date, $3) RETURNING id`,
    [patient.id, day, status],
  );
  made.push({ patient: patient.id, visit: visit.id });
  return visit.id;
}

test.describe.serial("G202 reception day search", () => {
  let wanted;
  let other;

  test.beforeAll(async () => {
    day = (await one(`SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS d`)).d;
    wanted = await booked("Searched", `P_${number}`, "9000000001");
    other = await booked("Phone Lookalike", `PX${number.slice(0, 3)}Z`, `98${number}11`);
    await booked("Stayed Away", `Q_${number}`, "9000000003", "no_show");
  });

  test.afterAll(async () => {
    await query(`DELETE FROM giniflow_visits WHERE id = ANY($1)`, [made.map((m) => m.visit)]);
    await query(`DELETE FROM patients WHERE id = ANY($1)`, [made.map((m) => m.patient)]);
  });

  const found = async (term) => (await searchDayVisits(day, term, db)).map((row) => row.visitId);

  test("1. a file number finds only that patient, however it is typed", async () => {
    for (const term of [`P_${number}`, `p${number}`, `P-${number}`]) {
      expect(await found(term), term).toEqual([wanted]);
    }
  });

  test("2. digits alone still search phone numbers", async () => {
    expect(await found(`98${number}11`)).toEqual([other]);
    expect(await found(`+91 98${number}11`)).toEqual([other]);
  });

  test("3. a match hidden by the chosen list is announced, not reported as missing", async ({
    page,
  }) => {
    await loginAs(page, "reception");
    await gotoReady(page, "/giniflow/station/reception?tab=arrivals", () =>
      page.getByLabel("Search today's arrivals"),
    );
    await page.getByLabel("Search today's arrivals").fill(`Q_${number}`);
    await expect(page.getByText(`Stayed Away ${number}x`)).toBeVisible();
    await expect(page.getByText("Nobody on today's list matches")).toHaveCount(0);
    await page
      .getByRole("button", { name: /On the floor/ })
      .first()
      .click();
    await expect(page.getByText(/1 more patient matches/)).toBeVisible();
    await page.getByRole("button", { name: "Show all matches" }).click();
    await expect(page.getByText(`Stayed Away ${number}x`)).toBeVisible();
  });
});

import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;
const made = {};
let holiday = null;

const priorVisit = (patient, daysAgo, status = "completed") =>
  query(
    `INSERT INTO appointments (patient_id, patient_name, appointment_date, visit_type,
                               doctor_name, status)
     VALUES ($1, 'prior', $2::date - $3::int, 'Follow Up', 'Dr Prior ${tag}', $4)`,
    [patient, ids.day, daysAgo, status],
  );

const flagsFrom = (rows) =>
  Object.fromEntries(
    Object.entries(made).map(([key, m]) => [
      key,
      rows.find((r) => (r.visitId ?? r.id) === m.visit)?.recentConsult ?? null,
    ]),
  );

const collect = (value, out = []) => {
  if (Array.isArray(value)) value.forEach((v) => collect(v, out));
  else if (value && typeof value === "object") {
    if ("recentConsult" in value && (value.visitId || value.id)) out.push(value);
    Object.values(value).forEach((v) => collect(v, out));
  }
  return out;
};

test.describe.serial("G145 patients back within 3 days of a consultation are marked", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made.recent = await extraVisit(ids, "RcRecent", { healthray: false });
    made.old = await extraVisit(ids, "RcOld", { healthray: false });
    made.holiday = await extraVisit(ids, "RcHoliday", { healthray: false });
    made.booked = await extraVisit(ids, "RcBooked", {
      healthray: false,
      visitType: "FU within 3 days",
    });
    made.unseen = await extraVisit(ids, "RcUnseen", { healthray: false });

    await priorVisit(made.recent.patient, 2);
    await priorVisit(made.old.patient, 5);
    await priorVisit(made.holiday.patient, 4);
    await priorVisit(made.unseen.patient, 1, "checkedin");
    const { rows } = await query(
      `INSERT INTO clinic_holidays (holiday_date, remarks) VALUES ($1::date - 2, $2)
       ON CONFLICT (holiday_date) DO NOTHING RETURNING id`,
      [ids.day, `G145 ${tag}`],
    );
    holiday = rows[0]?.id ?? null;
  });

  test.afterAll(async () => {
    if (holiday) await query(`DELETE FROM clinic_holidays WHERE id = $1`, [holiday]);
    for (const m of Object.values(made)) {
      await query(`DELETE FROM giniflow_visit_events WHERE visit_id = $1`, [m.visit]);
      await query(`DELETE FROM giniflow_visits WHERE id = $1`, [m.visit]);
      await query(`DELETE FROM appointments WHERE patient_id = $1`, [m.patient]);
      await query(`DELETE FROM patients WHERE id = $1`, [m.patient]);
    }
    await tearDown(ids);
  });

  const expectFlags = (flags) => {
    expect(flags.recent).toMatchObject({ doctor: `Dr Prior ${tag}` });
    expect(flags.recent.date).toBeTruthy();
    expect(flags.holiday).toMatchObject({ doctor: `Dr Prior ${tag}` });
    expect(flags.booked).toEqual({ booked: true });
    expect(flags.old).toBeNull();
    expect(flags.unseen).toBeNull();
  };

  test("1. reception and the floor board carry the same flag", async () => {
    for (const m of Object.values(made)) {
      await query(`UPDATE giniflow_visits SET current_status = 'checked_in' WHERE id = $1`, [
        m.visit,
      ]);
      await query(
        `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
         VALUES ($1, 'checked_in', 'reception', NOW() - interval '10 minutes')`,
        [m.visit],
      );
    }
    const api = await apiAs("admin");
    const urls = [
      `/api/giniflow/stations/reception/arrivals?date=${ids.day}`,
      `/api/giniflow/board?date=${ids.day}`,
    ];
    for (const url of urls) {
      const res = await api.get(url);
      expect(res.ok(), `${url} ${res.status()}`).toBeTruthy();
      const rows = collect(await res.json());
      const flags = flagsFrom(rows);
      expectFlags(flags);
    }
    await api.dispose();
  });

  test("2. the per-patient pages carry it too", async () => {
    const api = await apiAs("admin");
    const pages = [
      ["doctor", made.recent.visit, true],
      ["mo", made.holiday.visit, true],
      ["vitals", made.booked.visit, true],
      ["mo", made.old.visit, false],
      ["vitals", made.unseen.visit, false],
    ];
    for (const [station, visit, flagged] of pages) {
      const res = await api.get(`/api/giniflow/stations/${station}/${visit}`);
      expect(res.ok(), `${station} ${res.status()}`).toBeTruthy();
      const body = await res.json();
      const flag = body.recentConsult ?? body.consult?.recentConsult ?? null;
      if (flagged) expect(flag, station).toBeTruthy();
      else expect(flag, station).toBeNull();
    }
    await api.dispose();
  });

  test("3. reception shows the badge only on patients back within 3 days", async ({ page }) => {
    await loginAs(page, "admin");
    const row = (label) => page.locator(".ar-row", { hasText: `P4 ${label} ${tag}` }).first();
    await gotoReady(page, "/giniflow/station/reception", () => row("RcRecent"));
    await expect(row("RcRecent").getByTestId("recent-consult-chip")).toHaveText("↻ Within 3 days");
    await expect(row("RcRecent").getByTestId("recent-consult-chip")).toHaveAttribute(
      "title",
      new RegExp(`Last consulted on .* by Dr Prior ${tag} — back within 3 days`),
    );
    await expect(row("RcBooked").getByTestId("recent-consult-chip")).toHaveAttribute(
      "title",
      /Booked as a follow-up within 3 days/,
    );
    await expect(row("RcOld").getByTestId("recent-consult-chip")).toHaveCount(0);
    await expect(row("RcUnseen").getByTestId("recent-consult-chip")).toHaveCount(0);
  });

  test("4. the consultant's patient header shows when and by whom", async ({ page }) => {
    await query(`UPDATE giniflow_visits SET current_status = 'with_doctor' WHERE id = $1`, [
      made.recent.visit,
    ]);
    await loginAs(page, "banshali");
    const chip = () => page.getByTestId("recent-consult-chip").first();
    await gotoReady(page, `/giniflow/station/doctor/${made.recent.visit}`, chip);
    await expect(chip()).toContainText(`seen`);
    await expect(chip()).toContainText(`Dr Prior ${tag}`);
  });
});

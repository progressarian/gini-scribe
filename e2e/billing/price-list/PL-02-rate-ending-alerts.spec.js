import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../../helpers/db.mjs";
import { USERS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const alerts = await import("../../../server/services/billing/rateEndingAlerts.js");
const rates = await import("../../../server/services/billing/categoryRates.js");
const schemes = await import("../../../server/services/patientSchemes.js");
const notifications = await import("../../../server/services/notifications.js");

const db = getPool();
const ctx = { actorId: USERS.admin.id, ip: "10.6.6.8" };
const tag = crypto.randomBytes(3).toString("hex");
const scheme = `ple_${tag}`;
const END = "2031-03-31";
const ids = {};

const admin = { doctor_id: USERS.admin.id, role: "admin" };
const reception = { doctor_id: USERS.reception_admin.id, role: "reception_admin" };
const open = () =>
  query(
    `SELECT dedupe_key, severity, title, body, link FROM notifications
      WHERE dedupe_key LIKE $1 AND resolved_at IS NULL ORDER BY id`,
    [`${alerts.RATE_ENDING_KEY}${END}%`],
  ).then((r) => r.rows);
const sweep = (today) => alerts.runRateEndingSweep(db, today);

test.describe.serial("PL-02 category prices ending alerts", () => {
  test.beforeAll(async () => {
    await query(`DELETE FROM notifications WHERE dedupe_key LIKE $1`, [
      `${alerts.RATE_ENDING_KEY}${END}%`,
    ]);
    await schemes.createScheme({ code: scheme, label: `PLE ${tag}` }, db, ctx);
    const group = await one(
      `INSERT INTO service_groups (code, name) VALUES ($1, $2) RETURNING id`,
      [`PLEG-${tag}`, `PLE group ${tag}`],
    );
    const sub = await one(
      `INSERT INTO service_subgroups (group_id, code, name) VALUES ($1, $2, 'PLE sub') RETURNING id`,
      [group.id, `PLES-${tag}`],
    );
    for (const code of ["A", "B"]) {
      ids[code] = (
        await one(
          `INSERT INTO service_items (code, name, subgroup_id, base_price, kind)
           VALUES ($1, $2, $3, 100, 'procedure') RETURNING id`,
          [`PLE${code}-${tag}`, `PLE ${code} ${tag}`, sub.id],
        )
      ).id;
      await rates.saveRate(
        {
          scheme_code: scheme,
          service_item_id: ids[code],
          rate: 90,
          valid_from: "2030-04-01",
          valid_to: END,
        },
        ctx,
        db,
      );
    }
  });

  test.afterAll(async () => {
    await query(`DELETE FROM notifications WHERE dedupe_key LIKE $1`, [
      `${alerts.RATE_ENDING_KEY}${END}%`,
    ]);
    await query(`DELETE FROM category_item_rates WHERE scheme_code = $1`, [scheme]);
    await query(`DELETE FROM service_items WHERE code LIKE $1`, [`PLE%-${tag}`]);
    await query(`DELETE FROM service_subgroups WHERE code = $1`, [`PLES-${tag}`]);
    await query(`DELETE FROM service_groups WHERE code = $1`, [`PLEG-${tag}`]);
    await query(`DELETE FROM patient_schemes WHERE code = $1`, [scheme]);
  });

  test("1. nothing is raised more than a week before the year ends", async () => {
    const result = await sweep("2031-03-23");
    expect(result).toMatchObject({ daysLeft: 8, stage: null, raised: false });
    expect(await open()).toEqual([]);
  });

  test("2. one week before, admins are told once with a link to the price list", async () => {
    expect(await sweep("2031-03-24")).toMatchObject({ stage: 7, raised: true });
    expect(await sweep("2031-03-24")).toMatchObject({ stage: 7, raised: false });
    expect(await sweep("2031-03-25")).toMatchObject({ stage: 7, raised: false });
    const rows = await open();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      dedupe_key: `${alerts.RATE_ENDING_KEY}${END}:7`,
      severity: "warning",
      title: "Category prices end in 1 week",
      link: "/settings/price-list",
    });
    expect(rows[0].body).toMatch(/prices across .* end on 31 Mar 2031/);
  });

  test("3. only admins see it", async () => {
    const mine = await notifications.listNotifications(admin, {}, db);
    expect(mine.rows.some((n) => n.title === "Category prices end in 1 week")).toBe(true);
    const theirs = await notifications.listNotifications(reception, {}, db);
    expect(theirs.rows.some((n) => n.title.startsWith("Category prices end"))).toBe(false);
  });

  test("4. each later stage replaces the one before", async () => {
    const expected = [
      ["2031-03-26", 5, "Category prices end in 5 days", "warning"],
      ["2031-03-29", 2, "Category prices end in 2 days", "warning"],
      ["2031-03-30", 1, "Category prices end in 1 day", "critical"],
      ["2031-03-31", 0, "Category prices end today", "critical"],
    ];
    for (const [today, stage, title, severity] of expected) {
      expect(await sweep(today)).toMatchObject({ stage, raised: true });
      const rows = await open();
      expect(rows, today).toHaveLength(1);
      expect(rows[0]).toMatchObject({ title, severity });
    }
  });

  test("5. a late first run still raises the stage it is in", async () => {
    await query(`DELETE FROM notifications WHERE dedupe_key LIKE $1`, [
      `${alerts.RATE_ENDING_KEY}${END}%`,
    ]);
    expect(await sweep("2031-03-28")).toMatchObject({ daysLeft: 3, stage: 5, raised: true });
    expect((await open())[0].title).toBe("Category prices end in 3 days");
  });

  test("6. once next year's prices are set the reminder clears itself", async () => {
    for (const id of [ids.A, ids.B]) {
      await rates.saveRate(
        {
          scheme_code: scheme,
          service_item_id: id,
          rate: 95,
          valid_from: "2031-04-01",
          valid_to: "2032-03-31",
        },
        ctx,
        db,
      );
    }
    const result = await sweep("2031-03-29");
    expect(result.raised).toBe(false);
    expect(await open()).toEqual([]);
  });

  test("7. after the year ends nothing stays open", async () => {
    expect(await sweep("2031-04-01")).toMatchObject({ stage: null, raised: false });
    expect(await open()).toEqual([]);
  });
});

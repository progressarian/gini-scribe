import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../../helpers/db.mjs";
import { USERS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { financialYearEnd } from "../../../shared/financialYear.js";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const svc = await import("../../../server/services/billing/priceList.js");
const rates = await import("../../../server/services/billing/categoryRates.js");
const schemes = await import("../../../server/services/patientSchemes.js");

const db = getPool();
const ctx = { actorId: USERS.reception_admin.id, ip: "10.6.6.7" };
const tag = crypto.randomBytes(3).toString("hex");
const c = (name) => `pl_${name}_${tag}`;
const ids = {};
const days = {};

const list = () => svc.priceList({ kind: "procedure", q: tag }, db);
const itemOf = (grid, id) => grid.items.find((i) => i.service_item_id === id);
const rowsOf = (scheme, itemId) =>
  query(
    `SELECT rate::text, bill_code, valid_from::text, valid_to::text FROM category_item_rates
      WHERE scheme_code = $1 AND service_item_id = $2 ORDER BY valid_from`,
    [scheme, itemId],
  ).then((r) => r.rows);

test.describe.serial("PL-01 price list service", () => {
  test.beforeAll(async () => {
    await schemes.createScheme({ code: c("cghs"), label: `PL CGHS ${tag}` }, db, ctx);
    await schemes.createScheme({ code: c("paid"), label: "Paid", parent_code: c("cghs") }, db, ctx);
    const group = await one(
      `INSERT INTO service_groups (code, name) VALUES ($1, $2) RETURNING id`,
      [`PLG-${tag}`, `PL group ${tag}`],
    );
    const sub = await one(
      `INSERT INTO service_subgroups (group_id, code, name) VALUES ($1, $2, 'PL sub') RETURNING id`,
      [group.id, `PLS-${tag}`],
    );
    const item = (code, price) =>
      one(
        `INSERT INTO service_items (code, name, subgroup_id, base_price, kind)
         VALUES ($1, $2, $3, $4, 'procedure') RETURNING id`,
        [`${code}-${tag}`, `PL ${code} ${tag}`, sub.id, price],
      ).then((r) => r.id);
    ids.dressing = await item("DRESS", 300);
    ids.suture = await item("SUTURE", 500);
    const d = await one(
      `SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS today,
              ((NOW() AT TIME ZONE 'Asia/Kolkata')::date + 1)::text AS tomorrow,
              ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1)::text AS yesterday`,
    );
    Object.assign(days, d);
  });

  test.afterAll(async () => {
    await query(`DELETE FROM category_item_rates WHERE scheme_code LIKE $1`, [`pl\\_%${tag}`]);
    await query(`DELETE FROM service_items WHERE code LIKE $1`, [`%-${tag}`]);
    await query(`DELETE FROM service_subgroups WHERE code = $1`, [`PLS-${tag}`]);
    await query(`DELETE FROM service_groups WHERE code = $1`, [`PLG-${tag}`]);
    await query(`DELETE FROM patient_schemes WHERE parent_code = $1`, [c("cghs")]);
    await query(`DELETE FROM patient_schemes WHERE code = $1`, [c("cghs")]);
  });

  test("1. every item shows a price for every active category", async () => {
    const grid = await list();
    expect(grid.total).toBe(2);
    expect(grid.financial_year_end).toBe(financialYearEnd(days.today));
    const codes = grid.categories.map((cat) => cat.code);
    expect(codes).toEqual(expect.arrayContaining([c("cghs"), c("paid")]));
    expect(itemOf(grid, ids.dressing).base_price).toBe(300);
    expect(itemOf(grid, ids.dressing).prices[c("paid")]).toMatchObject({
      rate: 300,
      source: "base",
      own_rate: null,
    });
  });

  test("2. saving with no end date ends the prices on the financial year end", async () => {
    await rates.saveRate(
      { scheme_code: c("cghs"), service_item_id: ids.dressing, rate: 250, bill_code: "DR1" },
      ctx,
      db,
    );
    const result = await svc.savePriceList(
      {
        changes: [
          { scheme_code: c("cghs"), service_item_id: ids.dressing, rate: 260 },
          { scheme_code: c("paid"), service_item_id: ids.suture, rate: "420.50" },
        ],
      },
      ctx,
      db,
    );
    expect(result.failed).toEqual([]);
    expect(result.saved).toHaveLength(2);
    expect(result.valid_to).toBe(financialYearEnd(days.today));
    expect(await rowsOf(c("cghs"), ids.dressing)).toEqual([
      {
        rate: "260.00",
        bill_code: "DR1",
        valid_from: days.today,
        valid_to: financialYearEnd(days.today),
      },
    ]);
    const grid = await list();
    expect(itemOf(grid, ids.dressing).prices[c("paid")]).toMatchObject({
      rate: 260,
      source: "parent",
    });
    expect(itemOf(grid, ids.suture).prices[c("paid")]).toMatchObject({
      rate: 420.5,
      source: "own",
      own_rate: 420.5,
    });
  });

  test("3. a later price trims the dated one before it", async () => {
    await svc.savePriceList(
      {
        valid_from: days.tomorrow,
        changes: [{ scheme_code: c("cghs"), service_item_id: ids.dressing, rate: 270 }],
      },
      ctx,
      db,
    );
    expect(await rowsOf(c("cghs"), ids.dressing)).toEqual([
      { rate: "260.00", bill_code: "DR1", valid_from: days.today, valid_to: days.today },
      {
        rate: "270.00",
        bill_code: "DR1",
        valid_from: days.tomorrow,
        valid_to: financialYearEnd(days.tomorrow),
      },
    ]);
    const later = await svc.priceList({ kind: "procedure", q: tag, date: days.tomorrow }, db);
    expect(itemOf(later, ids.dressing).prices[c("cghs")].rate).toBe(270);
  });

  test("3b. a price to the year end replaces an older open-ended one; a shorter one doesn't", async () => {
    await rates.saveRate(
      { scheme_code: c("cghs"), service_item_id: ids.suture, rate: 450, valid_from: "2025-04-01" },
      ctx,
      db,
    );
    const short = await rates
      .saveRate(
        {
          scheme_code: c("cghs"),
          service_item_id: ids.suture,
          rate: 400,
          valid_from: days.tomorrow,
          valid_to: days.tomorrow,
        },
        ctx,
        db,
      )
      .catch((e) => e);
    expect(short.status).toBe(409);
    const result = await svc.savePriceList(
      { changes: [{ scheme_code: c("cghs"), service_item_id: ids.suture, rate: 470 }] },
      ctx,
      db,
    );
    expect(result.failed).toEqual([]);
    expect(await rowsOf(c("cghs"), ids.suture)).toEqual([
      { rate: "450.00", bill_code: null, valid_from: "2025-04-01", valid_to: days.yesterday },
      {
        rate: "470.00",
        bill_code: null,
        valid_from: days.today,
        valid_to: financialYearEnd(days.today),
      },
    ]);
  });

  test("4. a bad cell is reported and the rest still save", async () => {
    await schemes.updateScheme(c("paid"), { is_active: false }, db, ctx);
    const result = await svc.savePriceList(
      {
        changes: [
          { scheme_code: c("paid"), service_item_id: ids.dressing, rate: 99 },
          { scheme_code: c("cghs"), service_item_id: ids.suture, rate: 480 },
        ],
      },
      ctx,
      db,
    );
    await schemes.updateScheme(c("paid"), { is_active: true }, db, ctx);
    expect(result.saved).toEqual([
      { scheme_code: c("cghs"), service_item_id: ids.suture, rate: 480 },
    ]);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]).toMatchObject({
      scheme_code: c("paid"),
      service_item_id: ids.dressing,
    });
    expect(result.failed[0].error).toMatch(/retired/);
    expect(await rowsOf(c("paid"), ids.dressing)).toEqual([]);
  });

  test("5. prices can't start in the past, and the dates must be in order", async () => {
    const change = [{ scheme_code: c("cghs"), service_item_id: ids.suture, rate: 1 }];
    const past = await svc
      .savePriceList({ valid_from: days.yesterday, changes: change }, ctx, db)
      .catch((e) => e);
    expect(past.status).toBe(400);
    expect(past.message).toMatch(/can't start before today/);
    const backwards = await svc
      .savePriceList({ valid_from: days.tomorrow, valid_to: days.today, changes: change }, ctx, db)
      .catch((e) => e);
    expect(backwards.status).toBe(400);
    const empty = await svc.savePriceList({ changes: [] }, ctx, db).catch((e) => e);
    expect(empty.status).toBe(400);
  });

  test("6. every saved price is audited", async () => {
    const { rows } = await query(
      `SELECT count(*)::int AS n FROM billing_audit
        WHERE entity = 'category_item_rates' AND entity_id LIKE $1`,
      [`pl\\_%${tag}:%`],
    );
    expect(rows[0].n).toBeGreaterThanOrEqual(5);
  });

  test("7. carrying prices forward copies each ending price into the next year once", async () => {
    const END = "2033-03-31";
    const seedRate = (scheme, itemId, rate, from, to, code = null) =>
      rates.saveRate(
        {
          scheme_code: scheme,
          service_item_id: itemId,
          rate,
          bill_code: code,
          valid_from: from,
          valid_to: to,
        },
        ctx,
        db,
      );
    await seedRate(c("cghs"), ids.dressing, 310, "2032-04-01", END, "DRX");
    await seedRate(c("cghs"), ids.suture, 510, "2032-04-01", END);
    await seedRate(c("paid"), ids.suture, 490, "2032-04-01", END);
    await seedRate(c("paid"), ids.suture, 600, "2033-06-01", "2034-03-31");
    const before = await svc.endingRates(END, db);
    expect(before.rates).toBeGreaterThanOrEqual(2);
    const result = await svc.renewEndingRates({ end_date: END }, ctx, db);
    expect(result).toMatchObject({
      valid_from: "2033-04-01",
      valid_to: "2034-03-31",
      rates: 0,
    });
    expect(result.renewed).toBeGreaterThanOrEqual(2);
    expect((await rowsOf(c("cghs"), ids.dressing)).at(-1)).toEqual({
      rate: "310.00",
      bill_code: "DRX",
      valid_from: "2033-04-01",
      valid_to: "2034-03-31",
    });
    expect((await rowsOf(c("paid"), ids.suture)).map((r) => r.valid_from)).toEqual([
      days.today,
      "2032-04-01",
      "2033-06-01",
    ]);
    const again = await svc.renewEndingRates({ end_date: END }, ctx, db);
    expect(again.renewed).toBe(0);
    const audit = await query(
      `SELECT count(*)::int AS n FROM billing_audit
        WHERE entity = 'category_item_rates' AND entity_id = $1 AND action = 'create'`,
      [`${c("cghs")}:${ids.dressing}:2033-04-01`],
    );
    expect(audit.rows[0].n).toBe(1);
  });
});

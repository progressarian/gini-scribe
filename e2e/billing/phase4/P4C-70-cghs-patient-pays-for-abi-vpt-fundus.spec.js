import path from "node:path";
import { spawnSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../../helpers/db.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { buildTestEnv, repoRoot } from "../../setup/testEnv.mjs";
import {
  autoConsultation,
  desk,
  extraVisit,
  newTag,
  payRule,
  setUp,
  tearDown,
} from "./p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const { priceBill } = await import("../../../server/services/billing/priceBill.js");

const db = getPool();
const tag = newTag();
const SELF_PAY_SCHEMES = ["cghs_pensioner", "cghs_referral"];
const CGHS_FAMILY = [
  { code: "cghs", label: "CGHS", parent_code: null },
  { code: "cghs_pensioner", label: "CGHS Pensioner", parent_code: "cghs" },
  { code: "cghs_referral", label: "CGHS Referral", parent_code: "cghs" },
  { code: "cghs_paid", label: "CGHS Paid", parent_code: "cghs" },
];
const ITEMS = [
  { code: "MAC-ABI", name: "ABI", price: 500, cghs: null },
  { code: "MAC-VPT", name: "VPT", price: 300, cghs: null },
  { code: "MAC-FUNDUS", name: "Fundus Imaging", price: 500, cghs: 450 },
  { code: "MAC-PKG-ABI-VPT", name: "ABI,VPT", price: 600, cghs: null },
  { code: "MAC-PKG-ABI-VPT-FUNDUS", name: "ABI,VPT,Fundus", price: 800, cghs: null },
  { code: "HR-ABI-VPT", name: "ABI,VPT HealthRay", price: 600, cghs: null },
  { code: "HR-ABI-VPT-FUNDUS", name: "ABI,VPT,Fundus HealthRay", price: 800, cghs: null },
  { code: "OPD-OI011", name: "OI011 Fundus Photo", price: 0, cghs: 450 },
];
const PARTS = [
  ["MAC-PKG-ABI-VPT", ["MAC-ABI", "MAC-VPT"]],
  ["MAC-PKG-ABI-VPT-FUNDUS", ["MAC-ABI", "MAC-VPT", "MAC-FUNDUS"]],
];
const RULE_COUNT = SELF_PAY_SCHEMES.length * ITEMS.length;

let ids;
let autoBefore;
let payerBefore;
const item = {};
const createdSchemes = [];

const runScript = (...flags) => {
  const result = spawnSync("node", ["scripts/set-cghs-self-pay-tests.mjs", ...flags], {
    cwd: path.join(repoRoot, "server"),
    env: buildTestEnv(),
    encoding: "utf8",
    timeout: 120_000,
  });
  expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
  expect(result.stdout).toContain("localhost:5435/gini_scribe_test");
  return result.stdout;
};

const selfPayRules = () =>
  one(
    `SELECT count(*)::int AS n FROM category_payment_rules
      WHERE is_active AND patient_pays = 'full' AND service_item_id = ANY($1::int[])`,
    [Object.values(item)],
  ).then((row) => row.n);

const quote = (category, codes) =>
  priceBill(
    { category, date: ids.day, role: desk.role, lines: codes.map((c) => ({ item: item[c] })) },
    db,
  );

const money = (priced) => [priced.totals.patient_payable, priced.totals.claim];
const billMoney = (bill) => [bill.totals.payable, bill.totals.claim];

async function billFor(label, category, itemIds) {
  const { visit } = await extraVisit(ids, label, { healthray: false });
  let bill = await bills.openDraft(visit, desk, db);
  bill = await bills.setCategory(bill.id, { category }, desk, db);
  for (const itemId of itemIds) {
    bill = await bills.addLine(bill.id, { item_id: itemId }, desk, db);
  }
  return bill;
}

async function payAndFinalise(bill) {
  await query(
    `INSERT INTO payments (bill_id, mode, amount, received_by) VALUES ($1,'cash',$2,$3)`,
    [bill.id, (bill.totals.payable / 100).toFixed(2), desk.actorId],
  );
  return bills.finaliseBill(bill.id, { version: bill.version }, desk, db);
}

const storedLines = (billId) =>
  query(
    `SELECT service_item_id, patient_payable::float8 AS patient, claim_amount::float8 AS claim
       FROM bill_lines WHERE bill_id = $1 AND is_live ORDER BY line_no`,
    [billId],
  ).then((r) => r.rows);

test.describe.serial("P4C-70 CGHS patients pay for ABI, VPT and Fundus themselves", () => {
  test.setTimeout(180_000);

  test.beforeAll(async () => {
    for (const scheme of CGHS_FAMILY) {
      const { rows } = await query(
        `INSERT INTO patient_schemes (code, label, parent_code, is_active)
         VALUES ($1, $2, $3, TRUE) ON CONFLICT (code) DO NOTHING RETURNING code`,
        [scheme.code, scheme.label, scheme.parent_code],
      );
      if (rows.length) createdSchemes.push(scheme.code);
    }
    payerBefore = (await one(`SELECT payer_name FROM patient_schemes WHERE code = 'cghs'`))
      .payer_name;
    await query(`UPDATE patient_schemes SET payer_name = 'CGHS Chandigarh' WHERE code = 'cghs'`);
    ids = await setUp(tag);
    autoBefore = await autoConsultation(false);
    for (const spec of ITEMS) {
      const row = await one(
        `INSERT INTO service_items (code, name, subgroup_id, base_price, kind)
         VALUES ($1, $2, $3, $4, 'procedure') RETURNING id`,
        [spec.code, `${spec.name} ${tag}`, ids.subgroup, spec.price],
      );
      item[spec.code] = row.id;
      if (spec.cghs !== null) {
        await query(
          `INSERT INTO category_item_rates (scheme_code, service_item_id, rate, valid_from)
           VALUES ('cghs', $1, $2, '2026-01-01')`,
          [row.id, spec.cghs],
        );
      }
    }
    for (const [pkg, parts] of PARTS) {
      for (const part of parts) {
        await query(
          `INSERT INTO service_item_package_parts (package_item_id, part_item_id) VALUES ($1, $2)`,
          [item[pkg], item[part]],
        );
      }
    }
    for (const scheme of SELF_PAY_SCHEMES) {
      await payRule(ids, scheme, { name: `${scheme} nothing`, patient_pays: "nothing" });
    }
  });

  test.afterAll(async () => {
    if (autoBefore !== undefined) await autoConsultation(autoBefore);
    await tearDown(ids);
    await query(`UPDATE patient_schemes SET payer_name = $1 WHERE code = 'cghs'`, [payerBefore]);
    await query(
      `DELETE FROM patient_schemes WHERE code = ANY($1::text[]) AND parent_code IS NOT NULL`,
      [createdSchemes],
    );
    await query(`DELETE FROM patient_schemes WHERE code = ANY($1::text[])`, [createdSchemes]);
  });

  test("1. before the change, the tests are claimed from CGHS", async () => {
    for (const scheme of SELF_PAY_SCHEMES) {
      expect(money(await quote(scheme, ["MAC-ABI"])), scheme).toEqual([0, 50000]);
    }
  });

  test("2. a dry run reports every rule and saves none", async () => {
    expect(runScript()).toContain(`Dry run: ${RULE_COUNT} rule(s) would change`);
    expect(await selfPayRules()).toBe(0);
  });

  test("3. applying saves the rules once, however often it runs", async () => {
    expect(runScript("--apply")).toContain(`Saved: ${RULE_COUNT} rule(s) changed`);
    expect(runScript("--apply")).toContain("Saved: 0 rule(s) changed");
    expect(await selfPayRules()).toBe(RULE_COUNT);
  });

  test("4. every one of the items is now paid in full by the patient", async () => {
    for (const scheme of SELF_PAY_SCHEMES) {
      for (const spec of ITEMS) {
        const amount = (spec.cghs ?? spec.price) * 100;
        expect(money(await quote(scheme, [spec.code])), `${scheme} ${spec.code}`).toEqual([
          amount,
          0,
        ]);
      }
    }
  });

  test("5. added together they take the package price, still paid by the patient", async () => {
    for (const scheme of SELF_PAY_SCHEMES) {
      expect(money(await quote(scheme, ["MAC-ABI", "MAC-VPT"]))).toEqual([60000, 0]);
      expect(money(await quote(scheme, ["MAC-ABI", "MAC-VPT", "MAC-FUNDUS"]))).toEqual([80000, 0]);
    }
  });

  test("6. a real bill charges the tests and still claims everything else", async () => {
    for (const [index, scheme] of SELF_PAY_SCHEMES.entries()) {
      const tests = [item["MAC-ABI"], item["MAC-VPT"], item["MAC-FUNDUS"]];
      const draft = await billFor(`Mix${index}`, scheme, [...tests, ids.dressing]);
      expect(billMoney(draft), scheme).toEqual([80000, 50000]);
      const bill = await payAndFinalise(draft);
      expect([bill.status, bill.claim_status], scheme).toEqual(["final", "pending"]);
      const lines = await storedLines(bill.id);
      const own = lines.filter((line) => tests.includes(line.service_item_id));
      expect(own).toHaveLength(3);
      expect(own.reduce((sum, line) => sum + line.patient, 0)).toBe(800);
      expect(own.every((line) => line.claim === 0)).toBe(true);
      expect(lines.find((line) => line.service_item_id === ids.dressing)).toMatchObject({
        patient: 0,
        claim: 500,
      });
    }
  });

  test("7. a bill with only these tests has nothing to claim", async () => {
    const draft = await billFor("Only", "cghs_pensioner", [item["MAC-VPT"]]);
    const bill = await payAndFinalise(draft);
    expect([bill.totals.payable, bill.totals.claim, bill.claim_status]).toEqual([30000, 0, "none"]);
  });

  test("8. CGHS Paid and general patients are charged as before", async () => {
    expect(money(await quote("cghs_paid", ["MAC-FUNDUS"]))).toEqual([45000, 0]);
    expect(money(await quote(null, ["MAC-FUNDUS"]))).toEqual([50000, 0]);
  });

  test("9. reverting sends the tests back to the CGHS claim", async () => {
    expect(runScript("--revert", "--apply")).toContain(`Saved: ${RULE_COUNT} rule(s) changed`);
    expect(await selfPayRules()).toBe(0);
    expect(money(await quote("cghs_referral", ["MAC-ABI"]))).toEqual([0, 50000]);
    expect(runScript("--apply")).toContain(`Saved: ${RULE_COUNT} rule(s) changed`);
    expect(money(await quote("cghs_referral", ["MAC-ABI"]))).toEqual([50000, 0]);
  });
});

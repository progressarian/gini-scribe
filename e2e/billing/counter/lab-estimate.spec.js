import { test, expect } from "@playwright/test";
import { anonymousApi, apiAs } from "../../helpers/auth.mjs";
import { getPool, one, query } from "../../helpers/db.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { autoConsultation, desk, extraVisit, newTag } from "../phase4/p4-bills-fixture.mjs";
import { setUpLab, tearDownLab } from "./labEstimateFixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const { HOME_COLLECTION_CODE } = await import("../../../shared/billingVocab.js");

const db = getPool();
const tag = newTag();
let ids;
let autoBefore;

const call = async (role, path, data) => {
  const api = role ? await apiAs(role) : await anonymousApi();
  try {
    const url = `/api/billing/estimate${path}`;
    const res = data ? await api.post(url, { data }) : await api.get(url);
    return { status: res.status(), json: await res.json() };
  } finally {
    await api.dispose();
  }
};

const lines = (...items) => items.map((item_id) => ({ item_id }));
const price = async (body, role = "lab") => {
  const { status, json } = await call(role, "", body);
  expect(status, JSON.stringify(json)).toBe(200);
  return json;
};
const counts = () =>
  one(`SELECT (SELECT count(*) FROM bills)::int AS bills,
              (SELECT count(*) FROM bill_lines)::int AS lines,
              (SELECT count(*) FROM billing_audit)::int AS audit`);

test.describe.serial("Lab bill estimate", () => {
  test.beforeAll(async () => {
    autoBefore = await autoConsultation(false);
    ids = await setUpLab(tag);
  });

  test.afterAll(async () => {
    await tearDownLab(ids);
    if (autoBefore !== undefined) await autoConsultation(autoBefore);
  });

  test("lists lab tests only, with prices, in pages", async () => {
    const { json } = await call("lab", `/items?q=${tag}`);
    const found = json.items.map((item) => item.id);
    expect(found).toEqual(expect.arrayContaining([ids.hba1c, ids.cbc, ids.lipid, ids.pack]));
    expect(found).not.toContain(ids.brace);
    expect(json.items.find((item) => item.id === ids.cbc).rate).toBe(400);
    const next = await call("lab", `/items?q=${tag}&offset=2`);
    expect(next.json.items.map((item) => item.id)).toEqual(found.slice(2));
  });

  test("home collection takes the home discount off, the hospital does not", async () => {
    const home = await price({ lines: lines(ids.cbc), home_collection: true });
    expect(home.totals.payable).toBe(36000);
    expect(home.applied_codes[0]).toMatchObject({ code: HOME_COLLECTION_CODE, auto: true });
    const hospital = await price({ lines: lines(ids.cbc), home_collection: false });
    expect(hospital.totals.payable).toBe(40000);
    expect(hospital.applied_codes).toEqual([]);
  });

  test("a coupon applies, or is refused with a reason", async () => {
    const applied = await price({ lines: lines(ids.cbc), codes: [ids.coupon] });
    expect(applied.totals.payable).toBe(32000);
    const refused = await price({ lines: lines(ids.lipid), codes: [ids.coupon, "NOPE"] });
    expect(refused.totals.payable).toBe(60000);
    expect(refused.refused_codes.map((entry) => entry.reason)).toEqual(["items", "unknown"]);
  });

  test("suggested coupons show what they really save", async () => {
    const body = { lines: lines(ids.cbc) };
    const { json } = await call("lab", "/codes", body);
    const offer = json.codes.find((entry) => entry.code === ids.coupon);
    expect(offer.saves).toBe(8000);
    expect(json.codes.some((entry) => entry.code === ids.senior)).toBe(false);
    const older = await call("lab", "/codes", { ...body, age: 70 });
    expect(older.json.codes.find((entry) => entry.code === ids.senior).saves).toBe(5000);
  });

  test("a coupon for older patients follows the age entered", async () => {
    const body = { lines: lines(ids.cbc), codes: [ids.senior] };
    expect((await price({ ...body, age: 40 })).refused_codes[0].reason).toBe("patient");
    expect((await price({ ...body, age: 70 })).totals.payable).toBe(35000);
  });

  test("a custom discount can be a percent or an amount", async () => {
    const body = { lines: lines(ids.cbc, ids.hba1c) };
    const percent = await price({ ...body, manual_discount: { kind: "percent", value: "10" } });
    expect(percent.totals.payable).toBe(58500);
    const flat = await price({ ...body, manual_discount: { kind: "flat", value: "150" } });
    expect(flat.totals.payable).toBe(50000);
    const over = await call("lab", "", {
      ...body,
      manual_discount: { kind: "percent", value: "101" },
    });
    expect(over.status).toBe(400);
  });

  test("a category uses its own rate", async () => {
    await query(
      `INSERT INTO category_item_rates (scheme_code, service_item_id, rate, valid_from)
       VALUES ($1, $2, 275, '2026-01-01')`,
      [ids.pensioner, ids.cbc],
    );
    const { json } = await call("lab", `/items?q=${tag}&category=${ids.pensioner}`);
    expect(json.items.find((item) => item.id === ids.cbc).rate).toBe(275);
    const priced = await price({ lines: lines(ids.cbc), category: ids.pensioner });
    expect(priced.totals.actual).toBe(27500);
  });

  test("a package costs the package price and stays one entry", async () => {
    const priced = await price({ lines: lines(ids.hba1c, ids.pack) });
    expect(priced.totals.payable).toBe(95000);
    expect(priced.lines.map((line) => line.entry)).toEqual([0, 1, 1]);
  });

  test("a test already inside an added package is refused, as on a real bill", async () => {
    const { status, json } = await call("lab", "", { lines: lines(ids.cbc, ids.pack) });
    expect(status).toBe(409);
    expect(json.error).toContain(`already part of Lab package ${tag}`);
  });

  test("a test priced for each patient uses the price entered", async () => {
    const priced = await price({ lines: [{ item_id: ids.perPatient, agreed_rate: "325" }] });
    expect(priced.totals.payable).toBe(32500);
  });

  test("something that is not a lab test is refused", async () => {
    const { status, json } = await call("lab", "", { lines: lines(ids.brace) });
    expect(status).toBe(400);
    expect(json.error).toContain("not a lab test");
  });

  test("a real home-collection bill comes to the same total", async () => {
    const visit = await extraVisit(ids, "Estimate", { healthray: false });
    await query(`UPDATE giniflow_visits SET lab_site = 'home' WHERE id = $1`, [visit.visit]);
    const lab = { ...desk, role: "lab" };
    const draft = await bills.openDraft(visit.visit, lab, db);
    for (const item of [ids.hba1c, ids.pack]) {
      await bills.addLine(draft.id, { item_id: item }, lab, db);
    }
    await bills.addCode(draft.id, { code: ids.coupon }, lab, db);
    const bill = await bills.setBillDiscount(draft.id, { kind: "percent", value: 5 }, lab, db);
    const estimate = await price({
      lines: lines(ids.hba1c, ids.pack),
      codes: [ids.coupon],
      home_collection: true,
      manual_discount: { kind: "percent", value: 5 },
    });
    expect(bill.lines).toHaveLength(estimate.lines.length);
    expect(estimate.totals.payable).toBe(bill.totals.payable);
    expect(estimate.totals.discount).toBe(bill.totals.discount);
    expect(estimate.totals.actual).toBe(bill.totals.actual);
  });

  test("nothing is saved", async () => {
    const before = await counts();
    const body = { lines: lines(ids.cbc), codes: [ids.coupon], home_collection: true };
    await price(body);
    await call("lab", "/codes", body);
    expect(await counts()).toEqual(before);
  });

  test("only billing roles can use it", async () => {
    const body = { lines: lines(ids.cbc) };
    for (const role of ["lab", "lab_admin", "admin"]) await price(body, role);
    expect((await call("banshali", "", body)).status).toBe(403);
    expect((await call("banshali", "/items")).status).toBe(403);
    expect((await call(null, "", body)).status).toBe(403);
  });
});

import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient, unique } from "../helpers/builders.mjs";
import { one, query } from "../helpers/db.mjs";
import { patientApi } from "../helpers/patientApi.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

// Test packages: staff build them at /settings/app, the app shows them first in
// the lab booking sheet, and "Allow app offers" decides whether a discount may
// come off the package price.
const tag = unique("ALP");
const SHOTS = process.env.ALP_SHOTS;
const contexts = [];
const item = {};
let admin;
let patient;
let app;
let pack;

const openDay = (offset) => {
  for (let d = offset; ; d += 1) {
    const day = new Date(Date.now() + d * 86_400_000).toLocaleDateString("en-CA", {
      timeZone: "Asia/Kolkata",
    });
    if (new Date(`${day}T00:00:00Z`).getUTCDay() !== 0) return day;
  }
};
const listed = async () =>
  (await (await app.get(`/api/patient/app/lab-packages/${patient.id}`)).json()).items;
const mine = async () => (await listed()).find((p) => p.id === pack.id);
const pick = (key) => ({ test_name: item[key].name, service_item_id: item[key].id });
const quoteOf = async (body) => {
  const res = await app.post("/api/patient/app/lab-quote", {
    data: { patientId: patient.id, ...body },
  });
  expect(res.status(), await res.text()).toBe(200);
  return res.json();
};
const patch = async (data) => {
  const res = await admin.patch(`/api/app-lab-packages/${pack.id}`, { data });
  expect(res.status(), await res.text()).toBe(200);
  return res.json();
};
const order = (data) =>
  app.post("/api/patient/app/lab-orders", { data: { patientId: patient.id, ...data } });
const sum = (items) => Math.round(items.reduce((s, i) => s + i.price * 100, 0)) / 100;

test.describe.serial("App lab packages", () => {
  test.beforeAll(async () => {
    admin = await apiAs("admin");
    const post = async (path, data) => {
      const res = await admin.post(`/api/billing/master/${path}`, { data });
      expect(res.status(), await res.text()).toBe(201);
      return res.json();
    };
    const group = await post("groups", { code: `G_${tag}`, name: `Lab ${tag}` });
    const sub = await post("subgroups", { group_id: group.id, code: `S_${tag}`, name: "Blood" });
    for (const [key, base_price] of Object.entries({
      sugar: 300,
      lipid: 400,
      kidney: 300,
      vit: 1000,
    })) {
      const { id: test_catalog_id } = await one(
        `INSERT INTO giniflow_test_catalog (test_name, price) VALUES ($1, $2) RETURNING id`,
        [`${key} ${tag}`, base_price],
      );
      item[key] = await post("items", {
        code: `${key}_${tag}`,
        name: `${key} ${tag}`,
        subgroup_id: sub.id,
        base_price,
        kind: "test",
        test_catalog_id,
      });
    }
    await query(`UPDATE app_offers SET is_active = FALSE`);
    await query(
      `INSERT INTO app_offers (title, kind, value, rule, is_active)
       VALUES ($1, 'percent', 20, 'always', TRUE)`,
      [`Offer ${tag}`],
    );
    patient = await buildPatient({
      name: `Pack ${tag}`,
      file_no: unique("ALPF"),
      phone: `7${String(Math.random()).slice(2, 11)}`,
    });
    app = await patientApi(patient);
    contexts.push(admin, app);
  });

  test.afterAll(async () => {
    await query(`DELETE FROM lab_test_requests WHERE patient_id = $1`, [patient.id]);
    await query(`DELETE FROM app_lab_packages WHERE name LIKE $1`, [`%${tag}%`]);
    await query(`DELETE FROM app_offers WHERE title LIKE $1`, [`%${tag}%`]);
    await query(`DELETE FROM patients WHERE id = $1`, [patient.id]);
    await Promise.all(contexts.map((c) => c.dispose()));
  });

  test("staff create a package on the website", async ({ page }) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/settings/app/lab-packages", () =>
      page.getByRole("heading", { name: "Test packages" }),
    );
    await page.getByRole("button", { name: "Add package" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name shown to the patient").fill(`Sugar pack ${tag}`);
    for (const key of ["sugar", "lipid", "kidney"]) {
      await dialog.getByLabel("Add tests to the package", { exact: true }).fill(item[key].name);
      await dialog.getByRole("button", { name: `Add ${item[key].name}` }).click();
    }
    await dialog.getByLabel("Package price").fill("799");
    await expect(dialog.getByText("Patients save ₹201")).toBeVisible();
    await dialog.getByRole("switch", { name: /Show in the app/ }).click();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/web-form.png` });
    await dialog.getByRole("button", { name: "Add package" }).click();
    const row = page.getByRole("row").filter({ hasText: `Sugar pack ${tag}` });
    await expect(row).toContainText("₹799");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/web-list.png` });
    pack = await one(`SELECT id, allow_offers, is_active FROM app_lab_packages WHERE name = $1`, [
      `Sugar pack ${tag}`,
    ]);
    expect(pack).toMatchObject({ allow_offers: false, is_active: true });
  });

  test("the app lists it with its tests and what they cost one by one", async () => {
    expect(await mine()).toMatchObject({
      name: `Sugar pack ${tag}`,
      price: 799,
      list_price: 1000,
      allow_offers: false,
    });
    expect((await mine()).tests.map((t) => t.service_item_id)).toEqual([
      item.sugar.id,
      item.lipid.id,
      item.kidney.id,
    ]);
  });

  test("offers off: no discount on the package, only on other tests", async () => {
    const alone = await quoteOf({ packageIds: [pack.id] });
    expect(alone).toMatchObject({ subtotal: 799, discount: 0, est_total: 799, offer: null });
    expect(sum(alone.items)).toBe(799);
    expect(alone.coupons[0]).toMatchObject({ eligible: false, discount: 0 });
    const offerId = alone.coupons[0].id;
    expect((await quoteOf({ packageIds: [pack.id], offerId })).discount).toBe(0);
    const mixed = await quoteOf({ packageIds: [pack.id], tests: [pick("vit")] });
    expect(mixed).toMatchObject({ subtotal: 1799, discount: 200, est_total: 1599 });
  });

  test("offers on: the discount comes off the package too", async () => {
    await patch({ allow_offers: true });
    expect(await quoteOf({ packageIds: [pack.id] })).toMatchObject({
      subtotal: 799,
      discount: 160,
      est_total: 639,
    });
    await patch({ allow_offers: false });
  });

  test("a test already in the package is not charged twice", async () => {
    const quote = await quoteOf({ packageIds: [pack.id], tests: [pick("sugar")] });
    expect(quote.items).toHaveLength(3);
    expect(quote.subtotal).toBe(799);
  });

  test("two packages sharing a test never both charge for it", async () => {
    const res = await admin.post("/api/app-lab-packages", {
      data: {
        name: `Overlap ${tag}`,
        price: 900,
        is_active: true,
        test_ids: [item.sugar.id, item.vit.id],
      },
    });
    expect(res.status()).toBe(201);
    const other = await res.json();
    const quote = await quoteOf({ packageIds: [pack.id, other.id] });
    expect(quote.items).toHaveLength(4);
    expect(quote.subtotal).toBe(1799);
  });

  test("a package dearer than its tests is not shown to that patient", async () => {
    await patch({ price: 1001 });
    expect(await mine()).toBeUndefined();
    await patch({ price: 799 });
    expect(await mine()).toBeDefined();
  });

  test("bad packages are refused and only settings staff can change them", async () => {
    const post = (api, data) => api.post("/api/app-lab-packages", { data });
    const good = { name: `Bad ${tag}`, price: 100, test_ids: [item.sugar.id, item.vit.id] };
    expect((await post(admin, { ...good, test_ids: [item.sugar.id] })).status()).toBe(400);
    expect((await post(admin, { ...good, price: 0 })).status()).toBe(400);
    expect((await post(admin, { ...good, test_ids: [item.sugar.id, 99999999] })).status()).toBe(
      400,
    );
    const lab = await apiAs("lab");
    contexts.push(lab);
    expect((await post(lab, good)).status()).toBe(403);
    expect([401, 403]).toContain((await post(app, good)).status());
    expect(
      (await app.post("/api/patient/app/lab-quote", { data: { patientId: patient.id } })).status(),
    ).toBe(400);
  });

  test("an order keeps the package, and adding tests to it later keeps its price", async () => {
    const day = openDay(4);
    const home = {
      collection_type: "home",
      preferred_collection_date: day,
      address_house: "12",
      address_street: "Phase 7",
      address_landmark: "Park",
      address_pincode: "160061",
    };
    const res = await order({ ...home, package_ids: [pack.id] });
    expect(res.status(), await res.text()).toBe(201);
    const { request } = await res.json();
    expect(request).toMatchObject({ subtotal: 799, est_total: 799, discount_amount: 0 });
    expect(request.items.every((i) => i.package_id === pack.id)).toBe(true);
    expect(request.test_names).toHaveLength(3);

    await patch({ is_active: false });
    expect((await order({ collection_type: "hospital", package_ids: [pack.id] })).status()).toBe(
      410,
    );
    const more = await order({ ...home, tests: [pick("vit")], on_duplicate: "update" });
    expect(more.status(), await more.text()).toBe(201);
    expect((await more.json()).request).toMatchObject({
      id: request.id,
      subtotal: 1799,
      discount_amount: 200,
      est_total: 1599,
    });
    await patch({ is_active: true });
  });

  test("the lab team sees which package the tests came from", async ({ page }) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/lab-requests", () => page.getByText(`Pack ${tag}`).first());
    await expect(page.getByText(`Package: Sugar pack ${tag}`).first()).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/web-lab-request.png` });
  });

  test("single tests still quote as before, and a deleted package leaves the app", async () => {
    expect(await quoteOf({ tests: [pick("vit")] })).toMatchObject({
      subtotal: 1000,
      discount: 200,
      est_total: 800,
    });
    expect((await admin.delete(`/api/app-lab-packages/${pack.id}`)).status()).toBe(200);
    expect(await mine()).toBeUndefined();
  });
});

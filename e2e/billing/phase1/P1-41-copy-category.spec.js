import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { getPool, one, query } from "../../helpers/db.mjs";
import { chooseOption, choiceOf } from "../../helpers/pickers.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { priceLine } = await import("../../../server/services/billing/priceLine.js");

const tag = crypto.randomBytes(3).toString("hex");
const c = (name) => `p141_${name}_${tag}`;
const TOP = { code: c("top"), label: `P141 CGHS ${tag}` };
const PAID = { code: c("paid"), label: "Paid" };
const PENSIONER = { code: c("pen"), label: "Pensioner" };
const RETIRED = { code: c("old"), label: "Old" };
const OTHER = { code: c("other"), label: `P141 ECHS ${tag}` };
const NO_PAYER = { code: c("nopay"), label: `P141 No payer ${tag}` };
const MANY = 130;
const ids = {};
let admin;
let desk;
let reception;

const copyUrl = (code) => `/api/billing/master/categories/${code}/copy`;
const post = async (api, code, data) => {
  const response = await api.post(copyUrl(code), { data });
  return { status: response.status(), body: await response.json() };
};
const scheme = (code) => one(`SELECT * FROM patient_schemes WHERE code = $1`, [code]);
const rowsOf = async (table, code, order) =>
  (await query(`SELECT * FROM ${table} WHERE scheme_code = $1 ORDER BY ${order}`, [code])).rows;
const rates = (code) => rowsOf("category_item_rates", code, "service_item_id, valid_from");
const rules = (code) => rowsOf("category_rules", code, "name");
const payments = (code) => rowsOf("category_payment_rules", code, "name");
const contents = async (code) => ({
  scheme: await scheme(code),
  rates: await rates(code),
  rules: await rules(code),
  payments: await payments(code),
});
const nothingMade = async (...codes) => {
  const { rows } = await query(`SELECT code FROM patient_schemes WHERE code = ANY($1::text[])`, [
    codes,
  ]);
  expect(rows).toEqual([]);
};

const tree = (page) => page.getByRole("region", { name: "Categories" });
const pick = (page, { label, code }) =>
  tree(page).getByRole("button", { name: new RegExp(`^${label} ${code}\\b`) });
const details = (page, name) => page.getByRole("form", { name: `${name} details` });
const dialog = (page, name) => page.getByRole("dialog", { name: `Copy ${name}`, exact: true });

async function openCopy(page, category, name) {
  await pick(page, category).click();
  await details(page, name)
    .getByRole("button", { name: `Copy ${name}`, exact: true })
    .click();
  await expect(dialog(page, name)).toBeVisible();
  return dialog(page, name);
}

async function openCategories(page, role = "admin") {
  await loginAs(page, role);
  await gotoReady(page, "/settings/schemes", () => tree(page));
}

const addScheme = (s, extra = {}) => {
  const row = { code: s.code, label: s.label, ...extra };
  const keys = Object.keys(row);
  return query(
    `INSERT INTO patient_schemes (${keys.join(", ")})
     VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(row),
  );
};
const addRate = (code, item, rate, from, to = null) =>
  query(
    `INSERT INTO category_item_rates (scheme_code, service_item_id, rate, valid_from, valid_to, bill_name)
     VALUES ($1, $2, $3, $4, $5, 'Scheme name')`,
    [code, item, rate, from, to],
  );

test.describe.serial("P1-41 copy a category", () => {
  test.beforeAll(async () => {
    [admin, desk, reception] = await Promise.all(
      ["admin", "reception_admin", "reception"].map(apiAs),
    );
    const group = await one(
      `INSERT INTO service_groups (code, name) VALUES ($1, $1) RETURNING id`,
      [`P141G-${tag}`],
    );
    const sub = await one(
      `INSERT INTO service_subgroups (group_id, code, name) VALUES ($1, $2, $2) RETURNING id`,
      [group.id, `P141S-${tag}`],
    );
    Object.assign(ids, { group: group.id, sub: sub.id });
    const { rows } = await query(
      `INSERT INTO service_items (code, name, subgroup_id, base_price, kind, is_active)
       SELECT 'P141-' || $1 || '-' || n, 'P141 item ' || $1 || ' ' || n, $2, 1000, 'procedure', n <> 0
         FROM generate_series(0, $3::int) n ORDER BY n RETURNING id`,
      [tag, sub.id, MANY],
    );
    [ids.off, ...ids.items] = rows.map((r) => r.id);

    await addScheme(TOP, {
      color: "teal",
      payer_name: "CGHS Office",
      daily_cap: 12,
      requires_ref: true,
      requires_referral: true,
      print_category_on_bill: true,
      allow_pay_later: true,
    });
    await addScheme(PAID, { parent_code: TOP.code, color: "blue", daily_cap: 4 });
    await addScheme(PENSIONER, { parent_code: TOP.code });
    await addScheme(RETIRED, { parent_code: TOP.code, is_active: false });
    await addScheme(OTHER, { payer_name: "ECHS Office" });
    await addScheme(NO_PAYER);

    await query(
      `INSERT INTO category_item_rates (scheme_code, service_item_id, rate, valid_from, valid_to)
       SELECT $1, id, 700, '2026-04-01', '2099-03-31' FROM unnest($2::int[]) id`,
      [TOP.code, ids.items],
    );
    await addRate(PAID.code, ids.items[0], 650, "2020-04-01", "2021-03-31");
    await addRate(PAID.code, ids.items[0], 600, "2026-04-01", "2098-12-31");
    await addRate(PAID.code, ids.items[0], 620, "2099-01-01");
    await addRate(PAID.code, ids.off, 40, "2026-04-01");
    await query(
      `INSERT INTO category_rules (scheme_code, name, min_age, requires_card, mode, priority)
       VALUES ($1, 'Seniors', 60, TRUE, 'auto', 7), ($2, 'Pension card', 58, TRUE, 'suggest', 9)`,
      [PAID.code, PENSIONER.code],
    );
    await query(
      `INSERT INTO category_payment_rules
         (scheme_code, name, subgroup_id, patient_pays, patient_value, remainder, visit_types, is_active)
       VALUES ($1, 'Copay', $3, 'amount', 100, 'claim', ARRAY['New'], TRUE),
              ($1, 'Paused', NULL, 'nothing', NULL, 'adjustment', NULL, FALSE),
              ($2, 'Free', $3, 'nothing', NULL, 'claim', NULL, TRUE)`,
      [PAID.code, TOP.code, ids.sub],
    );
  });

  test.afterAll(async () => {
    const mine = `p141%${tag}%`;
    for (const table of ["category_item_rates", "category_rules", "category_payment_rules"]) {
      await query(
        `DELETE FROM ${table} WHERE scheme_code IN
           (SELECT code FROM patient_schemes WHERE code LIKE $1 OR parent_code LIKE $1)`,
        [mine],
      );
    }
    await query(`DELETE FROM patient_schemes WHERE parent_code LIKE $1`, [mine]);
    await query(`DELETE FROM patient_schemes WHERE code LIKE $1`, [mine]);
    await query(`DELETE FROM service_items WHERE subgroup_id = $1`, [ids.sub]);
    await query(`DELETE FROM service_subgroups WHERE id = $1`, [ids.sub]);
    await query(`DELETE FROM service_groups WHERE id = $1`, [ids.group]);
    await Promise.all([admin, desk, reception].map((api) => api?.dispose()));
  });

  test("1. a category is copied with its sub-categories, prices and rules", async () => {
    const before = await Promise.all([TOP, PAID, PENSIONER].map((s) => contents(s.code)));
    const { status, body } = await post(admin, TOP.code, {
      code: c("full"),
      label: `P141 Full ${tag}`,
      sub_categories: [
        { from_code: PAID.code, code: c("full_paid") },
        { from_code: PENSIONER.code, code: c("full_pen"), label: "Retired staff" },
      ],
    });
    expect(status, JSON.stringify(body)).toBe(201);
    expect(body).toMatchObject({ code: c("full"), parent_code: null });
    expect(body.copied).toEqual({ sub_categories: 2, rules: 2, payment_rules: 3, rates: MANY + 2 });

    expect(await scheme(c("full"))).toMatchObject({
      label: `P141 Full ${tag}`,
      color: "teal",
      payer_name: "CGHS Office",
      daily_cap: 12,
      requires_ref: true,
      requires_referral: true,
      requires_referral_doc: false,
      print_category_on_bill: true,
      allow_pay_later: true,
      is_active: true,
    });
    expect(await scheme(c("full_paid"))).toMatchObject({
      label: "Paid",
      parent_code: c("full"),
      color: "blue",
      daily_cap: 4,
    });
    expect((await scheme(c("full_pen"))).label).toBe("Retired staff");
    expect(await rates(c("full"))).toHaveLength(MANY);
    expect(
      (await rates(c("full_paid"))).map((r) => [
        r.service_item_id,
        r.rate,
        r.valid_from,
        r.valid_to,
      ]),
    ).toEqual([
      [ids.items[0], "600.00", "2026-04-01", "2098-12-31"],
      [ids.items[0], "620.00", "2099-01-01", null],
    ]);
    expect(await rules(c("full_paid"))).toEqual([
      expect.objectContaining({
        name: "Seniors",
        min_age: 60,
        requires_card: true,
        mode: "auto",
        priority: 7,
        is_active: false,
      }),
    ]);
    expect(await payments(c("full_paid"))).toEqual([
      expect.objectContaining({
        name: "Copay",
        subgroup_id: ids.sub,
        patient_value: "100.00",
        visit_types: ["New"],
        is_active: true,
      }),
      expect.objectContaining({ name: "Paused", is_active: false }),
    ]);
    expect(await Promise.all([TOP, PAID, PENSIONER].map((s) => contents(s.code)))).toEqual(before);
  });

  test("2. every copied row is in the audit, and the category says where it came from", async () => {
    const made = await one(
      `SELECT after FROM billing_audit
        WHERE entity = 'patient_schemes' AND entity_id = $1 AND action = 'create'`,
      [c("full_paid")],
    );
    expect(made.after.copied_from).toBe(PAID.code);
    const { rows } = await query(
      `SELECT entity, count(*)::int AS n FROM billing_audit
        WHERE action = 'create' AND after->>'scheme_code' = ANY($1::text[])
        GROUP BY entity ORDER BY entity`,
      [[c("full"), c("full_paid"), c("full_pen")]],
    );
    expect(rows).toEqual([
      { entity: "category_item_rates", n: MANY + 2 },
      { entity: "category_payment_rules", n: 3 },
      { entity: "category_rules", n: 2 },
    ]);
  });

  test("3. the copy bills at the copied price, and changing it leaves the original alone", async () => {
    const line = { item: ids.items[0], date: "2026-12-28", visitType: "New" };
    const priced = async (category) =>
      priceLine({ ...line, category }, getPool()).then((r) => [r.actual, r.patient_pays]);
    const original = await priced(PAID.code);
    expect(await priced(c("full_paid"))).toEqual(original);
    const saved = await admin.put("/api/billing/master/category-rates", {
      data: {
        scheme_code: c("full_paid"),
        service_item_id: ids.items[0],
        rate: 555,
        valid_from: "2026-04-01",
        valid_to: "2098-12-31",
      },
    });
    expect(saved.status(), await saved.text()).toBe(200);
    expect(await priced(PAID.code)).toEqual(original);
    expect(await priced(c("full_paid"))).not.toEqual(original);
  });

  test("4. a category can be copied without its sub-categories", async () => {
    const { status, body } = await post(admin, TOP.code, {
      code: c("alone"),
      label: `P141 Alone ${tag}`,
    });
    expect(status).toBe(201);
    expect(body.copied).toEqual({ sub_categories: 0, rules: 0, payment_rules: 1, rates: MANY });
    expect(
      await one(`SELECT 1 FROM patient_schemes WHERE parent_code = $1`, [c("alone")]),
    ).toBeFalsy();
  });

  test("5. a sub-category goes to the same parent, or to another", async () => {
    const same = await post(admin, PAID.code, { code: c("paid2"), label: "Paid 2" });
    expect(same.status).toBe(201);
    expect(same.body.parent_code).toBe(TOP.code);
    const moved = await post(admin, PAID.code, {
      code: c("echs_paid"),
      label: "Paid",
      parent_code: OTHER.code,
    });
    expect(moved.status).toBe(201);
    expect(moved.body).toMatchObject({ parent_code: OTHER.code, parent_label: OTHER.label });
    expect(await rates(c("echs_paid"))).toHaveLength(2);
  });

  test("6. a refused copy leaves nothing behind", async () => {
    const code = c("bad");
    const label = `P141 Bad ${tag}`;
    const refused = async (from, data, status, message) => {
      const result = await post(admin, from, { code, label, ...data });
      expect(result.status, JSON.stringify(result.body)).toBe(status);
      expect(result.body.error).toMatch(message);
      await nothingMade(code, c("bad_sub"));
    };
    await refused(TOP.code, { label: OTHER.label }, 409, /already exists/);
    await refused(
      TOP.code,
      { sub_categories: [{ from_code: PAID.code, code: PENSIONER.code }] },
      409,
      /already exists/,
    );
    await refused(
      TOP.code,
      { sub_categories: [{ from_code: RETIRED.code, code: c("bad_sub") }] },
      409,
      /not an active sub-category/,
    );
    await refused(
      OTHER.code,
      { sub_categories: [{ from_code: PAID.code, code: c("bad_sub") }] },
      409,
      /not an active sub-category/,
    );
    await refused(
      PAID.code,
      { sub_categories: [{ from_code: PENSIONER.code, code: c("bad_sub") }] },
      400,
      /has none of its own/,
    );
    await refused(
      TOP.code,
      {
        sub_categories: [
          { from_code: PAID.code, code: c("bad_sub"), label: "Same" },
          { from_code: PENSIONER.code, code: c("bad_sub2"), label: "same" },
        ],
      },
      409,
      /already exists/,
    );
    await refused(TOP.code, { parent_code: OTHER.code }, 400, /main category/);
    await refused(PAID.code, { parent_code: NO_PAYER.code }, 409, /no payer name/);
    await refused(c("missing"), {}, 404, /doesn't exist/);
    const taken = await post(admin, TOP.code, { code: OTHER.code, label });
    expect(taken.status).toBe(409);
    expect((await scheme(OTHER.code)).label).toBe(OTHER.label);

    await addRate(OTHER.code, ids.items[1], 50, "2026-04-01");
    await refused(PAID.code, { parent_code: OTHER.code }, 409, /too low for a payment rule/);
    await query(`DELETE FROM category_item_rates WHERE scheme_code = $1`, [OTHER.code]);
  });

  test("7. only an admin copies the daily limit, and reception can't copy", async () => {
    const byDesk = await post(desk, PAID.code, { code: c("desk"), label: "Desk copy" });
    expect(byDesk.status).toBe(201);
    expect((await scheme(c("desk"))).daily_cap).toBeNull();
    const refused = await post(reception, PAID.code, { code: c("rec"), label: "Reception copy" });
    expect(refused.status).toBe(403);
    await nothingMade(c("rec"));
  });

  test("8. on the screen a category is copied, opens, and is edited on its own", async ({
    page,
  }) => {
    await openCategories(page);
    const box = await openCopy(page, TOP, TOP.label);
    const name = `P141 Screen ${tag}`;
    const code = `p141_screen_${tag}`;
    await expect(box.getByLabel("New name")).toBeFocused();
    await expect(box.getByRole("button", { name: "Create copy" })).toBeDisabled();
    await expect(box.getByLabel("New code", { exact: true })).toBeHidden();
    await box.getByLabel("New name").fill(name);
    await page.keyboard.press("Enter");
    await expect(box).toHaveCount(0);
    await expect(page.getByText(new RegExp(`^Copied ${TOP.label}: .*prices`))).toBeVisible();

    const form = details(page, name);
    await expect(form.getByLabel("Payer name")).toHaveValue("CGHS Office");
    await form.getByLabel("Payer name").fill("New payer");
    await form.getByRole("button", { name: "Save" }).click();
    await expect.poll(async () => (await scheme(code)).payer_name).toBe("New payer");
    expect((await scheme(TOP.code)).payer_name).toBe("CGHS Office");

    await page.reload();
    await pick(page, { label: name, code: code }).click();
    await expect(details(page, name).getByLabel("Payer name")).toHaveValue("New payer");

    const children = async (parent) =>
      (
        await query(
          `SELECT label FROM patient_schemes WHERE parent_code = $1 AND is_active ORDER BY label`,
          [parent],
        )
      ).rows;
    expect(await children(code)).toEqual(await children(TOP.code));
    expect(await rates(code)).toHaveLength(MANY);

    const again = await openCopy(page, TOP, TOP.label);
    await again.getByLabel("New name").fill(`P141 Only ${tag}`);
    await again.locator("summary").click();
    await expect(again.getByLabel("New code", { exact: true })).toHaveValue(`p141_only_${tag}`);
    await again.getByRole("checkbox").uncheck();
    await expect(again.getByLabel("Pensioner")).toHaveCount(0);
    await again.getByRole("button", { name: "Create copy" }).click();
    await expect(details(page, `P141 Only ${tag}`)).toBeVisible();
    expect(await children(`p141_only_${tag}`)).toEqual([]);
  });

  test("9. on the screen a sub-category is copied into another category", async ({ page }) => {
    await openCategories(page, "reception_admin");
    const name = `${TOP.label} › ${PAID.label}`;
    const box = await openCopy(page, PAID, name);
    await expect(box.getByText(/limit is not copied/)).toBeVisible();
    await box.locator("summary").click();
    await chooseOption(choiceOf(box, "Copy into"), OTHER.label);
    await expect(box.getByText(/are not copied\. The copy uses those of/)).toBeVisible();
    await box.getByLabel("New code", { exact: true }).fill(PAID.code);
    await box.getByLabel("New name").fill("Paid here");
    await box.getByRole("button", { name: "Create copy" }).click();
    await expect(box.getByRole("alert")).toContainText("already exists");
    await box.getByLabel("New code", { exact: true }).fill(c("here"));
    await box.getByRole("button", { name: "Create copy" }).click();
    await expect(details(page, `${OTHER.label} › Paid here`)).toBeVisible();
    await expect(page.getByRole("button", { name: "Activate rule Seniors" })).toBeVisible();
  });

  test("10. Copy waits for unsaved edits, and Escape closes the window", async ({ page }) => {
    await openCategories(page);
    await pick(page, OTHER).click();
    const form = details(page, OTHER.label);
    const button = form.getByRole("button", { name: `Copy ${OTHER.label}`, exact: true });
    await form.getByLabel("Payer name").fill("Changed");
    await expect(button).toBeDisabled();
    await expect(form.getByText(/Save or undo your changes before copying/)).toBeVisible();
    await form.getByLabel("Payer name").fill("ECHS Office");
    await expect(button).toBeEnabled();
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(dialog(page, OTHER.label)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog(page, OTHER.label)).toHaveCount(0);
    await expect(button).toBeFocused();
  });

  test("11. a name already in use is refused as it is typed", async ({ page }) => {
    await openCategories(page);
    const top = await openCopy(page, TOP, TOP.label);
    const create = top.getByRole("button", { name: "Create copy" });
    const name = top.getByLabel("New name");
    for (const used of [TOP.label, `  ${OTHER.label.toLowerCase()} `]) {
      await name.fill(used);
      await expect(top.getByRole("alert")).toContainText("There is already a category called");
      await expect(name).toHaveAttribute("aria-invalid", "true");
      await expect(create).toBeDisabled();
    }
    await name.fill(`P141 Fresh ${tag}`);
    await expect(top.getByRole("alert")).toHaveCount(0);
    await expect(create).toBeEnabled();
    await top.getByRole("button", { name: "Cancel" }).click();

    const sub = await openCopy(page, PAID, `${TOP.label} › ${PAID.label}`);
    await sub.getByLabel("New name").fill("pensioner");
    await expect(sub.getByRole("alert")).toContainText(
      `${TOP.label} already has a sub-category called "Pensioner"`,
    );
    await sub.getByLabel("New name").fill(RETIRED.label);
    await expect(sub.getByRole("alert")).toContainText("(retired)");
    await sub.getByLabel("New name").fill("Pensioner");
    await sub.locator("summary").click();
    await chooseOption(choiceOf(sub, "Copy into"), NO_PAYER.label);
    await expect(sub.getByRole("alert")).toHaveCount(0);
  });

  test("12. single sub-categories can be left out of the copy", async ({ page }) => {
    await openCategories(page);
    const labelsOf = async (parent) =>
      (
        await query(
          `SELECT label FROM patient_schemes WHERE parent_code = $1 AND is_active ORDER BY label`,
          [parent],
        )
      ).rows.map((row) => row.label);
    const all = await labelsOf(TOP.code);
    const box = await openCopy(page, TOP, TOP.label);
    const remove = (label) => box.getByRole("button", { name: `Don't copy ${label}`, exact: true });
    await box.getByLabel("New name").fill(`P141 Fewer ${tag}`);
    await box.locator("summary").click();
    await remove("Pensioner").click();
    await expect(remove("Pensioner")).toHaveCount(0);
    await expect(
      box.getByText(`${all.length - 1} of ${all.length}`, { exact: true }),
    ).toBeVisible();
    await box.getByRole("button", { name: "Put back 1" }).click();
    await expect(remove("Pensioner")).toBeVisible();
    await remove("Pensioner").click();
    if (process.env.P141_SHOTS) {
      await box.getByLabel("New name").fill(TOP.label);
      await page.screenshot({ path: `${process.env.P141_SHOTS}/copy-remove.png` });
      await box.getByLabel("New name").fill(`P141 Fewer ${tag}`);
    }
    await box.getByRole("button", { name: "Create copy" }).click();
    await expect(details(page, `P141 Fewer ${tag}`)).toBeVisible();
    expect(await labelsOf(`p141_fewer_${tag}`)).toEqual(all.filter((l) => l !== "Pensioner"));

    const none = await openCopy(page, TOP, TOP.label);
    await none.locator("summary").click();
    for (const label of all) {
      await none.getByRole("button", { name: `Don't copy ${label}`, exact: true }).click();
    }
    await expect(none.getByRole("checkbox")).not.toBeChecked();
    await none.getByRole("checkbox").check();
    await expect(none.getByRole("button", { name: /^Don't copy/ })).toHaveCount(all.length);
  });

  test("13. sub-category names follow the new name and can be edited", async ({ page }) => {
    const source = { code: c("src"), label: `P141 Src ${tag}` };
    await addScheme(source);
    await addScheme(
      { code: c("src_a"), label: `${source.label} Paid` },
      { parent_code: source.code },
    );
    await addScheme({ code: c("src_b"), label: "Referral" }, { parent_code: source.code });
    await openCategories(page);
    const box = await openCopy(page, source, source.label);
    const paid = box.getByLabel(`Copy of ${source.label} Paid`, { exact: true });
    const referral = box.getByLabel("Copy of Referral", { exact: true });
    const create = box.getByRole("button", { name: "Create copy" });
    const label = `P141 BBMB ${tag}`;
    await expect(paid).toHaveValue(`${source.label} Paid`);
    await box.getByLabel("New name").fill(label);
    await expect(paid).toHaveValue(`${label} Paid`);
    await expect(referral).toHaveValue("Referral");
    await expect(box.getByText(`Code: p141_bbmb_${tag}_paid`, { exact: true })).toBeVisible();
    await referral.fill(` ${label} paid `);
    await expect(box.getByRole("alert").first()).toContainText("Two sub-categories have this name");
    await expect(create).toBeDisabled();
    await referral.fill("");
    await expect(box.getByRole("alert")).toHaveText("Enter a name.");
    await expect(create).toBeDisabled();
    await referral.fill("BBMB Referral");
    await expect(box.getByRole("alert")).toHaveCount(0);
    if (process.env.P141_SHOTS) {
      await page.screenshot({ path: `${process.env.P141_SHOTS}/copy-names.png` });
    }
    await create.click();
    await expect(details(page, label)).toBeVisible();
    const { rows } = await query(
      `SELECT label FROM patient_schemes WHERE parent_code = $1 ORDER BY label`,
      [`p141_bbmb_${tag}`],
    );
    expect(rows.map((row) => row.label).sort()).toEqual(["BBMB Referral", `${label} Paid`].sort());
    expect((await scheme(c("src_b"))).label).toBe("Referral");
  });

  test("14. the window fits a laptop and a phone", async ({ page }) => {
    await openCategories(page);
    const box = await openCopy(page, TOP, TOP.label);
    await box.getByLabel("New name").fill("CGHS 2");
    if (process.env.P141_SHOTS) {
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.screenshot({ path: `${process.env.P141_SHOTS}/copy-simple.png` });
    }
    await box.locator("summary").click();
    for (const [width, height] of [
      [1366, 768],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      const list = box.getByRole("region", { name: "Copy sub-categories" });
      expect(
        await list.evaluate((el) => el.clientHeight > 100 && el.scrollHeight <= el.clientHeight),
      ).toBe(true);
      const size = await box.boundingBox();
      await expect(box.getByRole("button", { name: "Create copy" })).toBeInViewport({ ratio: 1 });
      expect(size.x).toBeGreaterThanOrEqual(0);
      expect(size.x + size.width).toBeLessThanOrEqual(width);
      expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      if (process.env.P141_SHOTS) {
        await page.screenshot({ path: `${process.env.P141_SHOTS}/copy-${width}.png` });
      }
    }
  });
});

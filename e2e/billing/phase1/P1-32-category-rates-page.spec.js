import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../../helpers/auth.mjs";
import { one, query } from "../../helpers/db.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { pickDate, pickOption } from "../../helpers/pickers.mjs";
import { financialYearEnd } from "../../../shared/financialYear.js";
import { formatDate } from "../../../shared/dateFormat.js";

const tag = crypto.randomBytes(3).toString("hex");
const TOP = { code: `p132_${tag}`, label: `P132 CGHS ${tag}` };
const SUBS = [
  { code: `p132_paid_${tag}`, label: "CGHS Paid" },
  { code: `p132_ref_${tag}`, label: "CGHS Referral" },
  { code: `p132_pen_${tag}`, label: "Pensioner" },
];
const CONSULT = `P132 Consultation ${tag}`;
const DRESSING = `P132 Dressing ${tag}`;
const seed = {};

const CATEGORY_LABELS = Object.fromEntries([
  [TOP.code, TOP.label],
  ...SUBS.map((sub) => [sub.code, `${TOP.label} › ${sub.label}`]),
]);
const pickCategory = (page, value) => pickOption(page, "Category", CATEGORY_LABELS[value]);
const rates = (page) => page.getByRole("table", { name: "Rates" });
const row = (page, name) => rates(page).getByRole("row", { name: new RegExp(name) });
const rateOf = (scheme) =>
  query(
    `SELECT rate::text, bill_code, valid_from::text, valid_to::text FROM category_item_rates
      WHERE scheme_code = $1 AND service_item_id = $2 ORDER BY valid_from`,
    [scheme, seed.consult.id],
  ).then((r) => r.rows);

async function openRates(page) {
  await loginAs(page, "reception_admin");
  await gotoReady(page, "/settings/category-rates", () =>
    page.getByLabel("Category", { exact: true }),
  );
}

async function openEditor(page, name, box) {
  const edit = rates(page).getByRole("button", { name: `Edit rate for ${name}`, exact: true });
  await expect(async () => {
    await edit.click();
    await expect(box).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20000 });
}

async function editRate(page, name, values) {
  await rates(page)
    .getByRole("button", { name: `Edit rate for ${name}`, exact: true })
    .click();
  for (const [label, value] of Object.entries(values)) {
    await rates(page).getByLabel(`${label} for ${name}`, { exact: true }).fill(value);
  }
  await row(page, name).getByRole("button", { name: "Save", exact: true }).click();
}

test.describe.serial("P1-32 category rates page", () => {
  test.describe.configure({ retries: 1 });

  test.beforeAll(async () => {
    const api = await apiAs("admin");
    const post = async (path, data) => {
      const response = await api.post(`/api/billing/master/${path}`, { data });
      expect(response.status(), `${path} ${JSON.stringify(data)}`).toBe(201);
      return response.json();
    };
    seed.doctor = await one(
      `INSERT INTO doctors (name, role, pin, is_active) VALUES ($1, 'consultant', 'x', TRUE) RETURNING id`,
      [`Dr P132 ${tag}`],
    );
    const consultGroup = await post("groups", { code: `P132GC_${tag}`, name: `P132 Fees ${tag}` });
    const consultSub = await post("subgroups", {
      group_id: consultGroup.id,
      code: `P132SC_${tag}`,
      name: "OPD",
    });
    seed.otherGroup = await post("groups", { code: `P132GO_${tag}`, name: `P132 Care ${tag}` });
    const otherSub = await post("subgroups", {
      group_id: seed.otherGroup.id,
      code: `P132SO_${tag}`,
      name: "Wound care",
    });
    seed.consult = await post("items", {
      code: `P132C_${tag}`,
      name: CONSULT,
      subgroup_id: consultSub.id,
      base_price: 1000,
      kind: "consultation",
      doctor_id: seed.doctor.id,
      visit_type: "New",
    });
    await post("items", {
      code: `P132D_${tag}`,
      name: DRESSING,
      subgroup_id: otherSub.id,
      base_price: 250,
      kind: "procedure",
    });
    await post("categories", TOP);
    for (const sub of SUBS) await post("categories", { ...sub, parent_code: TOP.code });
    await api.dispose();
    seed.tomorrow = (
      await one(`SELECT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date + 1)::text AS d`)
    ).d;
    seed.today = (await one(`SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS d`)).d;
    seed.yesterday = (
      await one(`SELECT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1)::text AS d`)
    ).d;
  });

  test.afterAll(async () => {
    await query(`DELETE FROM category_item_rates WHERE scheme_code LIKE $1`, [`p132%${tag}`]);
    await query(
      `DELETE FROM service_item_price_history WHERE service_item_id IN
         (SELECT id FROM service_items WHERE code LIKE $1)`,
      [`P132%${tag}`],
    );
    await query(`DELETE FROM service_items WHERE code LIKE $1`, [`P132%${tag}`]);
    await query(`DELETE FROM service_subgroups WHERE code LIKE $1`, [`P132%${tag}`]);
    await query(`DELETE FROM service_groups WHERE code LIKE $1`, [`P132%${tag}`]);
    await query(`DELETE FROM patient_schemes WHERE parent_code = $1`, [TOP.code]);
    await query(`DELETE FROM patient_schemes WHERE code = $1`, [TOP.code]);
    if (seed.doctor) await query(`DELETE FROM doctors WHERE id = $1`, [seed.doctor.id]);
  });

  test("1. a CGHS rate with bill code CC02 is saved for a consultation item", async ({ page }) => {
    await openRates(page);
    await pickCategory(page, TOP.code);
    await expect(row(page, CONSULT)).toContainText("Base price");
    await editRate(page, CONSULT, { Rate: "800", "Bill code": "CC02" });
    await expect(row(page, CONSULT)).toContainText("₹800");
    await expect(row(page, CONSULT)).toContainText("Own");
    await expect(row(page, CONSULT)).toContainText("CC02");
    expect(await rateOf(TOP.code)).toEqual([
      {
        rate: "800.00",
        bill_code: "CC02",
        valid_from: seed.today,
        valid_to: financialYearEnd(seed.today),
      },
    ]);
  });

  test("2. CGHS Paid, CGHS Referral and Pensioner show it as inherited", async ({ page }) => {
    await openRates(page);
    for (const sub of SUBS) {
      await pickCategory(page, sub.code);
      await expect(
        page.getByRole("heading", { level: 2, name: `${TOP.label} › ${sub.label}` }),
      ).toBeVisible();
      const r = row(page, CONSULT);
      await expect(r).toContainText("₹800");
      await expect(r).toContainText("CC02");
      await expect(r).toContainText(`From ${TOP.label}`);
      await expect(r).toContainText("Inherited");
      await expect(
        r.getByRole("button", { name: `Clear rate for ${CONSULT}`, exact: true }),
      ).toHaveCount(0);
    }
  });

  test("3. a sub-category's own rate overrides the parent's for that sub-category only", async ({
    page,
  }) => {
    await openRates(page);
    await pickCategory(page, SUBS[2].code);
    await editRate(page, CONSULT, { Rate: "600" });
    await expect(row(page, CONSULT)).toContainText("₹600");
    await expect(row(page, CONSULT)).toContainText("CC02");
    await pickCategory(page, SUBS[0].code);
    await expect(row(page, CONSULT)).toContainText("₹800");
    expect((await rateOf(SUBS[2].code))[0]).toMatchObject({ rate: "600.00", bill_code: null });
  });

  test("4. setting only a bill code keeps the inherited rate", async ({ page }) => {
    await openRates(page);
    await pickCategory(page, SUBS[0].code);
    await rates(page)
      .getByRole("button", { name: `Edit rate for ${CONSULT}`, exact: true })
      .click();
    await expect(rates(page).getByLabel(`Rate for ${CONSULT}`, { exact: true })).toHaveValue("");
    await rates(page).getByLabel(`Bill code for ${CONSULT}`, { exact: true }).fill("CC03");
    await row(page, CONSULT).getByRole("button", { name: "Save", exact: true }).click();
    const r = row(page, CONSULT);
    await expect(r).toContainText("CC03");
    await expect(r).toContainText("₹800");
    await expect(r).toContainText(`From ${TOP.label}`);
    expect((await rateOf(SUBS[0].code))[0]).toMatchObject({ rate: null, bill_code: "CC03" });
  });

  test("4b. review: the rate box takes only an amount", async ({ page }) => {
    await openRates(page);
    await pickCategory(page, SUBS[0].code);
    const rate = rates(page).getByLabel(`Rate for ${CONSULT}`, { exact: true });
    await openEditor(page, CONSULT, rate);
    await expect(rate).toHaveValue("");
    await rate.pressSequentially("1e fgjdfhk00");
    await expect(rate).toHaveValue("100");
    await rate.fill("");
    await rate.pressSequentially("₹-1,250.555");
    await expect(rate).toHaveValue("1250.55");
    await row(page, CONSULT).getByRole("button", { name: "Cancel", exact: true }).click();
    expect((await rateOf(SUBS[0].code))[0]).toMatchObject({ rate: null, bill_code: "CC03" });
  });

  test("4c. review: bill code has no spaces, To can't be before From, From is required", async ({
    page,
  }) => {
    await openRates(page);
    await pickCategory(page, SUBS[0].code);
    await rates(page)
      .getByRole("button", { name: `Edit rate for ${CONSULT}`, exact: true })
      .click();
    const code = rates(page).getByLabel(`Bill code for ${CONSULT}`, { exact: true });
    await code.fill("");
    await code.pressSequentially("CC 04");
    await expect(code).toHaveValue("CC04");
    await expect(code).toHaveAttribute("maxlength", "40");
    await expect(
      rates(page).getByLabel(`Bill name for ${CONSULT}`, { exact: true }),
    ).toHaveAttribute("maxlength", "200");
    await rates(page).getByLabel(`From for ${CONSULT}`, { exact: true }).fill("2030-05-02");
    await rates(page).getByLabel(`To for ${CONSULT}`, { exact: true }).fill("2030-05-01");
    await rates(page).getByLabel(`To for ${CONSULT}`, { exact: true }).press("Enter");
    const save = row(page, CONSULT).getByRole("button", { name: "Save", exact: true });
    await expect(row(page, CONSULT).getByRole("alert")).toHaveText(/^Choose .*02\/May\/2030/);
    await rates(page).getByLabel(`From for ${CONSULT}`, { exact: true }).fill("");
    await rates(page).getByLabel(`From for ${CONSULT}`, { exact: true }).press("Enter");
    await expect(row(page, CONSULT).getByRole("alert").first()).toHaveText(
      "Enter a date like 15/Mar/2027.",
    );
    await expect(save).toBeVisible();
    await row(page, CONSULT).getByRole("button", { name: "Cancel", exact: true }).click();
    expect((await rateOf(SUBS[0].code))[0]).toMatchObject({ rate: null, bill_code: "CC03" });
  });

  test("4d. the To date fills in the financial year end and follows the From date", async ({
    page,
  }) => {
    await openRates(page);
    await pickCategory(page, SUBS[0].code);
    const from = rates(page).getByLabel(`From for ${CONSULT}`, { exact: true });
    const to = rates(page).getByLabel(`To for ${CONSULT}`, { exact: true });
    await openEditor(page, CONSULT, to);
    await expect(to).toHaveValue(formatDate(financialYearEnd(seed.today)));
    await from.fill("2030-05-02");
    await from.press("Tab");
    await expect(to).toHaveValue("31/Mar/2031");
    await from.fill("2031-02-10");
    await from.press("Tab");
    await expect(to).toHaveValue("31/Mar/2031");
    await to.fill("2031-01-31");
    await to.press("Tab");
    await from.fill("2030-06-01");
    await from.press("Tab");
    await expect(to).toHaveValue("31/Jan/2031");
    await row(page, CONSULT).getByRole("button", { name: "Cancel", exact: true }).click();
  });

  test("4e. a typed date is kept when Tab passes over the clear button", async ({ page }) => {
    await openRates(page);
    await pickCategory(page, SUBS[0].code);
    const to = rates(page).getByLabel(`To for ${CONSULT}`, { exact: true });
    await openEditor(page, CONSULT, to);
    await to.fill("2031-01-31");
    await to.press("Tab");
    await expect(page.getByRole("button", { name: "Clear date" }).last()).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(to).toHaveValue("31/Jan/2031");
    await row(page, CONSULT).getByRole("button", { name: "Cancel", exact: true }).click();
  });

  test("5. the group filter narrows the grid", async ({ page }) => {
    await openRates(page);
    await pickCategory(page, TOP.code);
    await expect(row(page, CONSULT)).toBeVisible();
    await pickOption(page, "Group", seed.otherGroup.name);
    await expect(row(page, DRESSING)).toBeVisible();
    await expect(row(page, CONSULT)).toHaveCount(0);
  });

  test("6. a change from tomorrow leaves today's rate and shows when it changes", async ({
    page,
  }) => {
    await openRates(page);
    await pickCategory(page, TOP.code);
    await editRate(page, CONSULT, { Rate: "900", From: seed.tomorrow });
    await expect(row(page, CONSULT)).toContainText("₹800");
    await expect(row(page, CONSULT)).toContainText(`Changes on ${formatDate(seed.tomorrow)}`);
    await pickDate(page, "As of", seed.tomorrow);
    await expect(row(page, CONSULT)).toContainText("₹900");
    expect(await rateOf(TOP.code)).toEqual([
      { rate: "800.00", bill_code: "CC02", valid_from: seed.today, valid_to: seed.today },
      {
        rate: "900.00",
        bill_code: "CC02",
        valid_from: seed.tomorrow,
        valid_to: financialYearEnd(seed.tomorrow),
      },
    ]);
  });

  test("7. clearing tomorrow's rate can go back to today's", async ({ page }) => {
    await openRates(page);
    await pickCategory(page, TOP.code);
    await pickDate(page, "As of", seed.tomorrow);
    await expect(row(page, CONSULT)).toContainText("₹900");
    await rates(page)
      .getByRole("button", { name: `Clear rate for ${CONSULT}`, exact: true })
      .click();
    await row(page, CONSULT)
      .getByRole("button", { name: "Clear and go back to ₹800", exact: true })
      .click();
    await expect(row(page, CONSULT)).toContainText("₹800");
    expect(await rateOf(TOP.code)).toEqual([
      {
        rate: "800.00",
        bill_code: "CC02",
        valid_from: seed.today,
        valid_to: financialYearEnd(seed.tomorrow),
      },
    ]);
  });

  test("8. clearing a sub-category's own rate goes back to the parent's", async ({ page }) => {
    await openRates(page);
    await pickCategory(page, SUBS[2].code);
    await expect(row(page, CONSULT)).toContainText("₹600");
    await rates(page)
      .getByRole("button", { name: `Clear rate for ${CONSULT}`, exact: true })
      .click();
    await expect(
      row(page, CONSULT).getByRole("button", { name: /^Clear and go back/ }),
    ).toHaveCount(0);
    await row(page, CONSULT).getByRole("button", { name: "Clear", exact: true }).click();
    await expect(row(page, CONSULT)).toContainText(`From ${TOP.label}`);
    await expect(row(page, CONSULT)).toContainText("₹800");
    expect(await rateOf(SUBS[2].code)).toEqual([]);
  });

  test("9. a refused save shows why in the row", async ({ page }) => {
    await openRates(page);
    await pickCategory(page, TOP.code);
    await editRate(page, CONSULT, { From: "2020-01-01", To: "2099-12-31" });
    await expect(row(page, CONSULT).getByRole("alert")).toContainText(
      "These dates overlap another rate for the same item",
    );
    expect(await rateOf(TOP.code)).toHaveLength(1);
  });

  test("10. looking at an old date never backdates a new rate", async ({ page }) => {
    await openRates(page);
    await pickCategory(page, TOP.code);
    await pickDate(page, "As of", seed.yesterday);
    await rates(page)
      .getByRole("button", { name: `Edit rate for ${CONSULT}`, exact: true })
      .click();
    await expect(rates(page).getByLabel(`From for ${CONSULT}`, { exact: true })).toHaveValue(
      formatDate(seed.today),
    );
    await row(page, CONSULT).getByRole("button", { name: "Cancel", exact: true }).click();
  });

  test("11. looking at a future date starts the rate on that date", async ({ page }) => {
    await openRates(page);
    await pickCategory(page, TOP.code);
    await pickDate(page, "As of", seed.tomorrow);
    await rates(page)
      .getByRole("button", { name: `Edit rate for ${CONSULT}`, exact: true })
      .click();
    await expect(rates(page).getByLabel(`From for ${CONSULT}`, { exact: true })).toHaveValue(
      formatDate(seed.tomorrow),
    );
    await row(page, CONSULT).getByRole("button", { name: "Cancel", exact: true }).click();
  });

  test("12. the history drawer lists every rate and clears a future one", async ({ page }) => {
    const api = await apiAs("admin");
    expect(
      (
        await api.put("/api/billing/master/category-rates", {
          data: {
            scheme_code: TOP.code,
            service_item_id: seed.consult.id,
            rate: 950,
            valid_from: seed.tomorrow,
          },
        })
      ).status(),
    ).toBe(200);
    await api.dispose();

    await openRates(page);
    await pickCategory(page, TOP.code);
    await expect(row(page, CONSULT)).toContainText(`Changes on ${formatDate(seed.tomorrow)}`);
    await rates(page)
      .getByRole("button", { name: `Every rate for ${CONSULT}`, exact: true })
      .click();
    const drawer = page.getByRole("dialog", { name: new RegExp(`rates · ${CONSULT}`) });
    const rows = drawer.getByRole("table", { name: "Every rate" }).getByRole("row");
    await expect(rows).toHaveCount(3);
    await drawer
      .getByRole("button", {
        name: `Clear the rate from ${formatDate(seed.tomorrow)}`,
        exact: true,
      })
      .click();
    await drawer
      .getByRole("button", {
        name: `Confirm clear the rate from ${formatDate(seed.tomorrow)}`,
        exact: true,
      })
      .click();
    await expect(rows).toHaveCount(2);
    await drawer.getByRole("button", { name: "Close", exact: true }).click();
    await expect(row(page, CONSULT)).not.toContainText("Changes on");
    expect(await rateOf(TOP.code)).toHaveLength(1);
  });

  test("13. search narrows the grid", async ({ page }) => {
    await openRates(page);
    await pickCategory(page, TOP.code);
    await page.getByLabel("Search", { exact: true }).fill(`P132C_${tag}`);
    await expect(row(page, CONSULT)).toBeVisible();
    await expect(row(page, DRESSING)).toHaveCount(0);
    await page.getByLabel("Search", { exact: true }).fill("nothing matches this");
    await expect(page.getByText("No item matches that search.")).toBeVisible();
  });

  test("14. Clear waits until it knows whether an earlier rate can come back", async ({ page }) => {
    await openRates(page);
    await pickCategory(page, TOP.code);
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route(
      `**/api/billing/master/category-rates/${TOP.code}/items/${seed.consult.id}`,
      async (route) => {
        await held;
        await route.fallback();
      },
    );
    await rates(page)
      .getByRole("button", { name: `Clear rate for ${CONSULT}`, exact: true })
      .click();
    const checking = row(page, CONSULT).getByRole("button", { name: "Checking…", exact: true });
    await expect(checking).toBeDisabled();
    release();
    await expect(
      row(page, CONSULT).getByRole("button", { name: "Clear", exact: true }),
    ).toBeEnabled();
    await row(page, CONSULT).getByRole("button", { name: "Keep", exact: true }).click();
    expect(await rateOf(TOP.code)).toHaveLength(1);
  });
});

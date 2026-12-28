import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { getPool, one, query } from "../helpers/db.mjs";
import { PATIENTS } from "../fixtures/data.mjs";
import { LAB_FIELDS, removeLabCatalog, seedLabCatalog } from "../fixtures/labCatalog.mjs";
import { saveResults } from "../../server/services/giniflow/labResults.js";

const ids = {};

test.describe.serial("LC14 the results form is grouped by test", () => {
  test.beforeAll(async () => {
    await seedLabCatalog(query);
    await query(
      `DELETE FROM giniflow_visits WHERE patient_id = $1
          AND visit_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`,
      [PATIENTS.general.id],
    );
    ids.visit = (
      await one(
        `INSERT INTO giniflow_visits (patient_id, visit_date, current_status)
         VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, 'checked_in') RETURNING id`,
        [PATIENTS.general.id],
      )
    ).id;
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role)
       VALUES ($1, 'checked_in', 'reception')`,
      [ids.visit],
    );
    ids.order = (
      await one(
        `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total, amount_paid,
                                          sample_status, kind)
         VALUES ($1, 'today', 'paid', 900, 900, 'processing', 'lab') RETURNING id`,
        [ids.visit],
      )
    ).id;
    for (const name of ["Lipid Profile", "RFT", "LC14 Unknown Test"]) {
      await query(
        `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price, status)
         VALUES ($1, $2, 300, 'processing')`,
        [ids.order, name],
      );
    }
  });
  test.afterAll(async () => {
    await query(`DELETE FROM lab_results WHERE lab_order_id = $1`, [ids.order]);
    await query(`DELETE FROM giniflow_visits WHERE id = $1`, [ids.visit]);
    await removeLabCatalog(query);
  });

  test("every ordered test starts open and the save bar never scrolls away", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/giniflow/station/lab/processing");
    await page.getByText(PATIENTS.general.name).first().click();
    const lipid = page.getByRole("button", { name: /^Lipid Profile \d/ });
    const rft = page.getByRole("button", { name: /^RFT \d/ });
    const unknown = page.getByRole("button", { name: /^LC14 Unknown Test \d/ });
    await expect(unknown).toHaveAttribute("aria-expanded", "true");
    await expect(unknown).toContainText("0 of 1 filled");
    await expect(page.getByLabel("LC14 Unknown Test result")).toBeVisible();
    await expect(lipid).toHaveAttribute("aria-expanded", "true");
    await expect(rft).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByText("3 tests · 0 values filled")).toBeVisible();
    await expect(lipid).toContainText("0 of 8 filled");

    const save = page.locator(".lr-dock").getByRole("button", { name: /^Type a value to save/ });
    const body = page.locator(".lab-pane .dp-scroll");
    for (const end of ["top", "bottom"]) {
      await body.evaluate((el, to) => (el.scrollTop = to === "top" ? 0 : el.scrollHeight), end);
      await expect(save).toBeInViewport({ ratio: 1 });
    }

    await page.getByLabel("Total Cholesterol result").fill("250");
    await expect(lipid).toContainText("1 of 8 filled");
    await expect(lipid).toContainText("1 abnormal");

    await expect(page.getByLabel("Creatinine, Serum result")).toBeVisible();
    await expect(page.getByText(/^\+ (More|Add back)/)).toHaveCount(0);

    await page.getByRole("button", { name: "Close all" }).click();
    await expect(page.getByLabel("Total Cholesterol result")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Open all" }).click();
    await expect(page.getByLabel("Total Cholesterol result")).toHaveValue("250");

    await page.getByRole("button", { name: "Save", exact: true }).click();
    const toast = page.locator(".gf .toast.show");
    await expect(toast).toBeVisible();
    const message = await toast.boundingBox();
    const dock = await page.locator(".lr-dock").boundingBox();
    expect(message.y + message.height).toBeLessThan(dock.y);
  });

  test("a number field keeps every digit typed, blocks a wrong value, and the server refuses words", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    await page.goto("/giniflow/station/lab/processing");
    await page.getByText(PATIENTS.general.name).first().click();
    const box = page.getByLabel("Triglycerides result");
    const type = async (text) => {
      await box.fill("");
      await box.pressSequentially(text);
    };
    await type("hghfjj");
    await expect(box).toHaveValue("");
    for (const [text, message] of [
      ["12,5", "Enter a number"],
      ["1.2345", "Use up to 2 decimal places"],
      ["-5", "This value can't be below zero"],
    ]) {
      await type(text);
      await expect(box).toHaveValue(text);
      await expect(box.locator("xpath=../..")).toContainText(message);
      await expect(page.getByRole("button", { name: /^Fix 1 value/ })).toBeDisabled();
    }
    await type("<0.1");
    await expect(box).toHaveValue("<0.1");
    await expect(box).not.toHaveAttribute("aria-invalid", "true");

    await type("2000");
    await expect(box).toHaveValue("2000");
    await expect(box.locator("xpath=../..")).toContainText("Check this value");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const check = page.getByRole("dialog").filter({ hasText: "Is this value correct?" });
    await expect(check).toContainText(PATIENTS.general.name);
    await expect(check).toContainText("2000");
    await check.getByRole("button", { name: "Go back and correct" }).click();
    await expect(box).toHaveValue("2000");

    await page.keyboard.press("Escape");
    const leave = page.getByRole("dialog").filter({ hasText: "Leave without saving?" });
    await expect(leave).toContainText("Triglycerides");
    await leave.getByRole("button", { name: "Go back and save" }).click();
    await expect(box).toHaveValue("2000");

    const refused = saveResults(
      ids.order,
      {
        rows: [
          {
            testId: String(LAB_FIELDS.triglycerides.id),
            testName: "Triglycerides",
            value: "hghfjj",
          },
        ],
      },
      getPool(),
    );
    await expect(refused).rejects.toMatchObject({
      status: 400,
      message: "Triglycerides: enter a number, e.g. 12.5 or <0.1",
    });
  });

  test("a hand-typed range box takes number ranges only", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/giniflow/station/lab/processing");
    await page.getByText(PATIENTS.general.name).first().click();
    const unknown = page.getByRole("button", { name: /^LC14 Unknown Test \d/ });
    const range = page.getByLabel("LC14 Unknown Test reference range");
    await range.pressSequentially("gxzfbhncn");
    await expect(range).toHaveValue("");
    await range.pressSequentially("0.7 -");
    await expect(page.getByText("Like 0.7 - 1.3, <5 or >40")).toBeVisible();
    await page.getByLabel("LC14 Unknown Test result").fill("1");
    await expect(unknown).toContainText("1 to fix");
    await expect(page.getByRole("button", { name: "Fix 1 value before saving" })).toBeDisabled();
    await range.press("End");
    await range.pressSequentially(" 1.3");
    await expect(range).toHaveValue("0.7 - 1.3");
    await expect(page.getByText("Like 0.7 - 1.3, <5 or >40")).toHaveCount(0);
    await range.fill("");
    await range.pressSequentially("<5");
    await expect(range).toHaveValue("<5");
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  });

  test("every catalogue test opens its settings", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/giniflow/station/lab/processing");
    await page.getByText(PATIENTS.general.name).first().click();
    const { id } = await one(
      `SELECT id FROM giniflow_test_catalog WHERE test_name = 'Lipid Profile'`,
    );
    await expect(
      page.getByRole("link", { name: "Open and update Lipid Profile (new tab)" }),
    ).toHaveAttribute("href", `/settings/tests/${id}`);
    await expect(page.getByRole("switch", { name: /print on the lab report/ })).toHaveCount(0);
  });

  test("a long reference range is cut in the row and shown in full on hover", async ({ page }) => {
    const longRange =
      "0.50-0.90\nChildren\nNeonates(premature):0.29-1.04\nNeonates(Fullterm):0.24-0.85\n2-12 months:0.17-0.42\n1yr to <3 yrs:0.24-0.41";
    await loginAs(page, "admin");
    await page.route(`**/api/giniflow/lab/${ids.order}/results*`, async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      for (const group of json.suggestions || [])
        for (const param of group.params)
          if (param.testName === "Creatinine, Serum") param.refRange = longRange;
      await route.fulfill({ response, json });
    });
    await page.goto("/giniflow/station/lab/processing");
    await page.getByText(PATIENTS.general.name).first().click();
    const row = page.locator(".lr-row").filter({ hasText: "Creatinine, Serum" });
    const trigger = row.locator(".lr-ref button");
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await trigger.hover();
    const tip = page.getByRole("tooltip");
    await expect(tip).toBeInViewport({ ratio: 1 });
    expect(await tip.innerText()).toBe(longRange);
    expect((await row.boundingBox()).height).toBeLessThan(60);
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/range-tip.png` });
    await page.mouse.move(0, 0);
    await expect(tip).toHaveCount(0);
  });
});

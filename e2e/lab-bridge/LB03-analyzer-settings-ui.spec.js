import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

assertTestDatabase(process.env.DATABASE_URL);
const { startJobWorkers, stopJobWorkers } = await import("../../server/services/jobs/workers.js");

const cleanUp = async () => {
  await query(
    `DELETE FROM lab_analyzer_test_map WHERE lab_test_catalog_id IN (SELECT id FROM lab_test_catalog WHERE name LIKE 'LB03%')`,
  );
  await query(`DELETE FROM lab_analyzers WHERE name LIKE 'LB03%'`);
  await query(`DELETE FROM lab_bridges WHERE name LIKE 'LB03%'`);
  await query(
    `DELETE FROM lab_report_tests WHERE report_id IN (SELECT id FROM lab_report_catalog WHERE name LIKE 'LB03%')`,
  );
  await query(`DELETE FROM lab_report_catalog WHERE name LIKE 'LB03%'`);
  await query(`DELETE FROM lab_test_catalog WHERE name LIKE 'LB03%'`);
};

const pick = async (page, label, option) => {
  await page.getByRole("button", { name: new RegExp(`^${label} `) }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
};

test.describe.serial("LB03 Settings → Analyzers and Analyzer codes", () => {
  test.beforeAll(async () => {
    await cleanUp();
    startJobWorkers();
    const report = await one(
      `INSERT INTO lab_report_catalog (name) VALUES ('LB03 Thyroid') RETURNING id`,
    );
    for (const name of ["LB03 TSH", "LB03 Free T4"]) {
      const t = await one(
        `INSERT INTO lab_test_catalog (name, unit) VALUES ($1, 'x') RETURNING id`,
        [name],
      );
      await query(`INSERT INTO lab_report_tests (report_id, test_id) VALUES ($1, $2)`, [
        report.id,
        t.id,
      ]);
    }
  });

  test.afterAll(async () => {
    await stopJobWorkers();
    await cleanUp();
  });

  test("1. lab staff do not see analyzer setup", async ({ page }) => {
    await loginAs(page, "lab");
    await page.goto("/settings/lab/bridges");
    await expect(page.getByRole("heading", { name: "Bridges" })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Lab settings" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Lab", exact: true })).toHaveCount(0);
  });

  test("2. admin adds a bridge, gets its key once, then adds an analyzer and changes its mode", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    await page.goto("/settings/lab-analyzers");
    await expect(page).toHaveURL(/\/settings\/lab\/analyzers$/);
    await expect(page.getByRole("link", { name: "Lab", exact: true })).toBeVisible();
    const side = page.getByRole("navigation", { name: "Lab settings" });
    for (const name of [
      "Label layout",
      "Sample types",
      "Reports → sample type",
      "Analyzers",
      "Bridges (lab PCs)",
      "Analyzer models",
      "Codes & ignored codes",
      "Code coverage",
    ]) {
      await expect(side.getByRole("link", { name, exact: true })).toBeVisible();
    }
    await side.getByRole("link", { name: "Bridges (lab PCs)" }).click();
    await expect(page).toHaveURL(/\/settings\/lab\/bridges$/);

    const addBridge = page.getByRole("form", { name: "Add bridge" });
    await addBridge.getByRole("button", { name: "+ Add bridge" }).click();
    await expect(addBridge.getByText("Enter a name, e.g. Lab PC 1")).toBeVisible();
    await addBridge.getByLabel("Bridge name").fill("LB03 Lab PC");
    await addBridge.getByLabel("Where it is").fill("Biochemistry");
    await addBridge.getByRole("button", { name: "+ Add bridge" }).click();
    const bridges = page.getByRole("table", { name: "Bridges" });
    const bridgeRow = bridges.getByRole("row", { name: /LB03 Lab PC/ });
    await expect(bridgeRow).toContainText("Never connected");
    await expect(bridgeRow).toContainText("No key yet");

    await bridgeRow.getByRole("button", { name: "Issue the key for LB03 Lab PC" }).click();
    await page.getByRole("button", { name: "Issue key" }).click();
    const key = page.getByLabel("Bridge key");
    await expect(key).toHaveText(/^glb_[a-f0-9]{12}_/);
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByLabel("Bridge key")).toHaveCount(0);
    await expect(bridgeRow).toContainText("Issued");

    await side.getByRole("link", { name: "Analyzers", exact: true }).click();
    const add = page.getByRole("form", { name: "Add analyzer", exact: true });
    await add.getByLabel("Name").fill("LB03 e411");
    await pick(page, "Model", "Roche cobas e 411");
    await pick(page, "Bridge", "LB03 Lab PC");
    await add.getByRole("textbox", { name: "COM port" }).fill("COM7");
    await pick(page, "Mode", "Host query");
    await add.getByRole("button", { name: "+ Add analyzer" }).click();
    const analyzers = page.getByRole("table", { name: "Analyzers" });
    const row = analyzers.getByRole("row", { name: /LB03 e411/ });
    await expect(row).toContainText("COM7 · 9600 8N1");
    await expect(row).toContainText("Host query");

    await row.getByRole("button", { name: "Edit LB03 e411" }).click();
    const edit = page.getByRole("form", { name: "Edit LB03 e411" });
    await edit.getByRole("button", { name: /^Mode / }).click();
    await page.getByRole("option", { name: "Results only", exact: true }).click();
    await edit.getByRole("button", { name: "Save analyzer" }).click();
    await expect(page.getByText("The analyzer stops getting orders from Scribe")).toBeVisible();
    await page.getByRole("button", { name: "Change to Results only" }).click();
    await expect(analyzers.getByRole("row", { name: /LB03 e411/ })).toContainText("Results only");
    expect((await one(`SELECT mode FROM lab_analyzers WHERE name = 'LB03 e411'`)).mode).toBe(
      "results_only",
    );
  });

  test("3. admin adds a code by searching the catalogue, then imports a CSV after a preview", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    await page.goto("/settings/lab/codes");
    await page
      .getByRole("group", { name: "Analyzer model" })
      .getByRole("button", { name: /Roche cobas e 411/ })
      .click();

    await expect(page.getByText("No codes for cobas e 411 yet.")).toBeVisible();
    await page.getByRole("button", { name: "+ Add code" }).first().click();
    await expect(page.getByRole("button", { name: "+ Add code" }).first()).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    const add = page.getByRole("form", { name: "Add analyzer code" });
    await add.getByLabel("Host code").fill("820");
    await add.getByPlaceholder("Search tests by name, e.g. TSH").fill("LB03 TS");
    await add.getByRole("button", { name: /LB03 TSH/ }).click();
    await add.getByRole("button", { name: "Save code" }).click();
    const codes = page.getByRole("table", { name: "cobas e 411 codes" });
    await expect(codes.getByRole("row", { name: /820/ })).toContainText("LB03 TSH");

    const csv =
      "host_code,machine_code,test_name\n820,1820,LB03 TSH\n21,21,LB03 Free T4\n99,99,Nope\n";
    await expect(page.getByRole("list", { name: "cobas e 411 code summary" })).toContainText(
      "1 host code",
    );
    await page.getByRole("button", { name: "Import CSV" }).click();
    await page
      .locator('input[type="file"]')
      .setInputFiles({ name: "e411.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    const summary = page.getByRole("list", { name: "What the import will do" });
    await expect(summary).toContainText("1 new");
    await expect(summary).toContainText("1 changed");
    await expect(summary).toContainText("1 test not found");
    await expect(page.getByRole("table", { name: "Import preview" })).toContainText(
      '"Nope" is not in the test catalogue',
    );
    expect(
      (
        await one(
          `SELECT count(*)::int AS n FROM lab_analyzer_test_map m JOIN lab_test_catalog c ON c.id = m.lab_test_catalog_id WHERE c.name LIKE 'LB03%'`,
        )
      ).n,
    ).toBe(1);

    await page.getByRole("button", { name: "Import 2 codes into cobas e 411" }).click();
    await expect(page.getByText("Import finished: 2 codes saved.")).toBeVisible({ timeout: 15000 });
    await expect(codes.getByRole("row", { name: /^21/ })).toContainText("LB03 Free T4");
    await expect(codes.getByRole("row", { name: /^820/ })).toContainText("1820");
  });

  test("4. retiring a code asks first and says what happens to its results", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/settings/lab/codes");
    await page
      .getByRole("group", { name: "Analyzer model" })
      .getByRole("button", { name: /Roche cobas e 411/ })
      .click();
    await page.getByRole("button", { name: "Retire code 21" }).click();
    await expect(page.getByText(/will wait in the unmatched list instead/)).toBeVisible();
    await page.getByRole("button", { name: "Retire code", exact: true }).click();
    await expect(page.getByRole("button", { name: "Retire code 21" })).toHaveCount(0);
    await page.getByLabel("Show retired codes").check();
    await expect(page.getByRole("row", { name: /^21/ })).toContainText("Retired");
  });
});

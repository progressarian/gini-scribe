import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { query } from "../helpers/db.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { PATIENT_SORTS } from "../../shared/patientListFilters.js";

const TAG = `Zfind${Date.now()}`;
const ids = {};
let api;

const addPatient = async (key, name, { sex, age, dob = null, scheme = null, daysOld, blocked }) => {
  const { rows } = await query(
    `INSERT INTO patients (name, sex, age, dob, scheme_code, is_blocked, created_at)
     VALUES ($1, $2, $3, $4::date, $5, $6, NOW() - $7::int * INTERVAL '1 day') RETURNING id`,
    [name, sex, age, dob, scheme, Boolean(blocked), daysOld],
  );
  ids[key] = rows[0].id;
};

const addVisits = (key, daysAgo, doctor = CONSULTANTS.banshali) =>
  query(
    `INSERT INTO consultations (patient_id, visit_date, visit_type, status, con_name, con_doctor_id)
     SELECT $1, CURRENT_DATE - d, 'OPD', 'completed', $3, $4 FROM unnest($2::int[]) d`,
    [ids[key], daysAgo, doctor.name, doctor.id],
  );

const day = async (ago) =>
  (await query(`SELECT (CURRENT_DATE - $1::int)::text AS d`, [ago])).rows[0].d;

const list = async (params = {}) => {
  const res = await api.get("/api/patients", { params: { q: TAG, limit: 50, ...params } });
  expect(res.status(), await res.text()).toBe(200);
  return res.json();
};

const keysOf = (body) =>
  body.data.map((row) => Object.keys(ids).find((key) => ids[key] === row.id));

const found = async (params) => {
  const body = await list(params);
  const keys = keysOf(body);
  expect(body.total).toBe(keys.length);
  return keys.sort();
};

test.describe.serial("V09 find patient: filters and sorting", () => {
  test.beforeAll(async () => {
    api = await apiAs("admin");
    await addPatient("asha", `Mrs. Asha ${TAG}`, {
      sex: "Female",
      age: 30,
      scheme: "cghs",
      daysOld: 400,
    });
    await addPatient("binod", `Binod ${TAG}`, {
      sex: "Male",
      age: 50,
      daysOld: 100,
      blocked: true,
    });
    await addPatient("charu", `Mr. Charu ${TAG}`, { sex: "Male", age: 70, daysOld: 10 });
    await addPatient("dev", `Dev ${TAG}`, {
      sex: "Other",
      age: 5,
      dob: `${new Date().getFullYear() - 41}-01-01`,
      daysOld: 0,
    });
    await addVisits("asha", [0, 20, 200]);
    await addVisits("binod", [100]);
    await addVisits("charu", [3, 10, 40, 50, 60, 400], CONSULTANTS.rahul);
    await query(
      `INSERT INTO diagnoses (patient_id, diagnosis_id, label, is_active)
       VALUES ($1, 'e2e-t2dm', 'Type 2 Diabetes', TRUE), ($2, 'e2e-old', 'Diabetes', FALSE)`,
      [ids.asha, ids.binod],
    );
  });

  test.afterAll(async () => {
    const all = Object.values(ids);
    await query(`DELETE FROM diagnoses WHERE patient_id = ANY($1)`, [all]);
    await query(`DELETE FROM consultations WHERE patient_id = ANY($1)`, [all]);
    await query(`DELETE FROM patients WHERE id = ANY($1)`, [all]);
    await api?.dispose();
  });

  test("each patient filter returns exactly the matching patients", async () => {
    expect(await found()).toEqual(["asha", "binod", "charu", "dev"]);
    expect(await found({ sex: "Male" })).toEqual(["binod", "charu"]);
    expect(await found({ scheme: "cghs" })).toEqual(["asha"]);
    expect(await found({ scheme: "none" })).toEqual(["binod", "charu", "dev"]);
    expect(await found({ diagnosis: "diabetes" })).toEqual(["asha"]);
    expect(await found({ diagnosis: "%" })).toEqual([]);
    expect(await found({ blocked: "yes" })).toEqual(["binod"]);
    expect(await found({ blocked: "no" })).toEqual(["asha", "charu", "dev"]);
  });

  test("only an administrator can filter by blocked patients", async () => {
    const reception = await apiAs("reception");
    const params = { q: TAG, blocked: "yes" };
    expect((await reception.get("/api/patients", { params })).status()).toBe(403);
    expect((await reception.get("/api/patients", { params: { q: TAG } })).status()).toBe(200);
    await reception.dispose();
  });

  test("age uses the date of birth when there is one, and returns the same age", async () => {
    expect(await found({ age_min: 40, age_max: 50 })).toEqual(["binod", "dev"]);
    expect(await found({ age_max: 0 })).toEqual([]);
    const { data } = await list({ sex: "Other" });
    expect(data[0].current_age).toBe(41);
  });

  test("visit filters count, date and lapse correctly", async () => {
    expect(await found({ visits: "none" })).toEqual(["dev"]);
    expect(await found({ visits: "one" })).toEqual(["binod"]);
    expect(await found({ visits: "few" })).toEqual(["asha"]);
    expect(await found({ visits: "many" })).toEqual(["charu"]);
    expect(await found({ not_seen: "3" })).toEqual(["binod"]);
    expect(await found({ not_seen: "6" })).toEqual([]);
    expect(await found({ visited_from: await day(100), visited_to: await day(90) })).toEqual([
      "binod",
    ]);
    expect(await found({ period: "week" })).toEqual(["asha", "charu"]);
  });

  test("a doctor and a date must match on the same visit", async () => {
    await addVisits("asha", [30], CONSULTANTS.rahul);
    const rahul = CONSULTANTS.rahul.id;
    expect(await found({ doctor_id: rahul })).toEqual(["asha", "charu"]);
    expect(await found({ doctor_id: rahul, period: "week" })).toEqual(["charu"]);
  });

  test("registration dates and combined filters narrow together", async () => {
    expect(await found({ registered_from: await day(101) })).toEqual(["binod", "charu", "dev"]);
    expect(await found({ registered_to: await day(50) })).toEqual(["asha", "binod"]);
    expect(await found({ sex: "Male", age_min: 60, blocked: "no", visits: "many" })).toEqual([
      "charu",
    ]);
  });

  test("every sort returns its own order, with titles ignored in names", async () => {
    const orders = {
      last_visit_desc: ["asha", "charu", "binod", "dev"],
      last_visit_asc: ["binod", "charu", "asha", "dev"],
      name_asc: ["asha", "binod", "charu", "dev"],
      name_desc: ["dev", "charu", "binod", "asha"],
      age_asc: ["asha", "dev", "binod", "charu"],
      age_desc: ["charu", "binod", "dev", "asha"],
      visits_desc: ["charu", "asha", "binod", "dev"],
      visits_asc: ["dev", "binod", "asha", "charu"],
      registered_desc: ["dev", "charu", "binod", "asha"],
      registered_asc: ["asha", "binod", "charu", "dev"],
    };
    expect(Object.keys(orders).sort()).toEqual(PATIENT_SORTS.map((s) => s.value).sort());
    for (const [sort, expected] of Object.entries(orders)) {
      expect(keysOf(await list({ sort })), sort).toEqual(expected);
    }
    expect(keysOf(await list())).toEqual(orders.last_visit_desc);
  });

  test("pages never repeat or skip a patient", async () => {
    const seen = [];
    for (const page of [1, 2, 3, 4]) {
      const body = await list({ sort: "name_asc", limit: 1, page });
      expect(body).toMatchObject({ page, total: 4, totalPages: 4 });
      seen.push(...keysOf(body));
    }
    expect(seen).toEqual(["asha", "binod", "charu", "dev"]);
  });

  test("patients registered the same day are ordered by file number, highest first", async () => {
    const numbered = [];
    try {
      for (const [fileNo, daysOld] of [
        [`P_99${TAG}`, 5],
        [`P_1000${TAG}`, 5],
        [`P_5${TAG}`, 1],
      ]) {
        const { rows } = await query(
          `INSERT INTO patients (name, file_no, created_at)
           VALUES ($1, $2, NOW() - $3::int * INTERVAL '1 day') RETURNING id`,
          [`Series${TAG}`, fileNo, daysOld],
        );
        numbered.push(rows[0].id);
      }
      const order = async (sort) =>
        (await list({ q: `Series${TAG}`, sort })).data.map((row) => row.file_no.split("Z")[0]);
      expect(await order("registered_desc")).toEqual(["P_5", "P_1000", "P_99"]);
      expect(await order("registered_asc")).toEqual(["P_99", "P_1000", "P_5"]);
    } finally {
      await query(`DELETE FROM patients WHERE id = ANY($1)`, [numbered]);
    }
  });

  test("values that aren't valid are refused, not ignored", async () => {
    for (const params of [
      { sort: "name; DROP TABLE patients" },
      { sex: "Unknown" },
      { age_min: "abc" },
      { visited_from: "2026-02-31" },
      { not_seen: "5" },
    ]) {
      const res = await api.get("/api/patients", { params });
      expect(res.status(), JSON.stringify(params)).toBe(400);
    }
  });

  const openFind = async (page, role) => {
    await loginAs(page, role);
    await gotoReady(page, "/find", () => page.getByPlaceholder(/Search by name/));
    await page.getByPlaceholder(/Search by name/).fill(TAG);
    await expect(names(page)).toHaveCount(4);
  };
  const names = (page) => page.locator(".find .lab-pt .pc-name > :first-child");
  const expectTidyPanel = async (panel) => {
    await expect(panel.getByRole("button", { name: "Apply filters" })).toBeInViewport({ ratio: 1 });
    const spilled = await panel
      .locator(".plf__pair")
      .evaluateAll(
        (pairs) =>
          pairs.flatMap((pair) =>
            [...pair.children].filter((cell) =>
              [...cell.querySelectorAll("button, input")].some(
                (field) =>
                  field.getBoundingClientRect().right > cell.getBoundingClientRect().right + 1,
              ),
            ),
          ).length,
      );
    expect(spilled).toBe(0);
  };
  const pick = async (scope, page, label, option) => {
    await scope.getByRole("button", { name: label, exact: true }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  };

  test("the page filters, shows what is active, and clears it", async ({ page }) => {
    await openFind(page, "admin");
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    const panel = page.getByRole("dialog", { name: "Filter patients" });
    await pick(panel, page, "Sex", "Male");
    await panel.getByLabel("Age from").fill("80");
    await panel.getByLabel("Age to").fill("60");
    await expect(names(page)).toHaveCount(4);
    await expectTidyPanel(panel);
    await page.screenshot({ path: "e2e/.artifacts/find-filters-open.png" });
    await panel.getByRole("button", { name: "Apply filters" }).click();
    await expect(panel).toBeHidden();
    await expect(names(page)).toHaveText([`Mr. Charu ${TAG}`]);
    await expect(page.getByRole("button", { name: "Remove filter: Age 60 to 80" })).toBeVisible();
    await page.screenshot({ path: "e2e/.artifacts/find-filters-applied.png" });

    await page.getByRole("button", { name: "Remove filter: Age 60 to 80" }).click();
    await expect(names(page)).toHaveCount(2);
    await page.getByRole("button", { name: "Clear all filters" }).click();
    await expect(names(page)).toHaveCount(4);
    await expect(page.getByRole("group", { name: "Active filters" })).toHaveCount(0);
  });

  test("the page sorts, and offers to clear filters that match nobody", async ({ page }) => {
    await openFind(page, "reception");
    await pick(page, page, "Sort by", "Age: oldest first");
    await expect(names(page)).toHaveText(
      ["Mr. Charu", "Binod", "Dev", "Mrs. Asha"].map((name) => `${name} ${TAG}`),
    );
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    const panel = page.getByRole("dialog", { name: "Filter patients" });
    await expect(panel.getByRole("button", { name: "Blocked", exact: true })).toHaveCount(0);
    await panel.getByLabel("Diagnosis").fill("nothing like this");
    await panel.getByRole("button", { name: "Apply filters" }).click();
    await expect(page.getByText("No patients match these filters")).toBeVisible();
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await expect(names(page)).toHaveCount(4);
  });

  test("the list opens newest first and moves by page", async ({ page }) => {
    const many = `Page${TAG}`;
    await query(
      `INSERT INTO patients (name, file_no, created_at)
       SELECT $1 || ' ' || n, 'P_' || (700000 + n) || $1, NOW() - (40 - n) * INTERVAL '1 day'
         FROM generate_series(1, 30) n`,
      [many],
    );
    try {
      await page.setViewportSize({ width: 1366, height: 900 });
      await loginAs(page, "admin");
      await gotoReady(page, "/find", () => page.getByPlaceholder(/Search by name/));
      await page.getByPlaceholder(/Search by name/).fill(many);
      await expect(names(page)).toHaveCount(25);
      await expect(names(page).first()).toHaveText(`${many} 30`);
      await expect(names(page).last()).toHaveText(`${many} 6`);
      await expect(page.getByRole("group", { name: "Patient totals" })).toHaveCount(0);
      await expect(page.getByRole("group", { name: "Visited", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Filter by staff member" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "+ Book" })).toHaveCount(0);
      await page.screenshot({ path: "e2e/.artifacts/find-list.png" });
      const pager = page.locator(".find .pgn");
      await expect(pager).toContainText("Showing 1–25 of 30 patients");
      await pager.scrollIntoViewIfNeeded();
      await expect(names(page)).toHaveCount(25);
      await page.screenshot({ path: "e2e/.artifacts/find-pager.png" });

      await pager.getByRole("button", { name: /Next/ }).click();
      await expect(pager).toContainText("Page 2 of 2");
      await expect(names(page)).toHaveCount(5);
      await expect(names(page).last()).toHaveText(`${many} 1`);

      await pager.getByRole("button", { name: "Rows per page" }).click();
      await page.getByRole("option", { name: "10", exact: true }).click();
      await expect(pager).toContainText("Showing 1–10 of 30 patients");
      await expect(names(page)).toHaveCount(10);

      const goTo = pager.getByLabel("Go to page");
      const go = pager.getByRole("button", { name: "Go", exact: true });
      await expect(go).toBeDisabled();
      await goTo.fill("3");
      await go.click();
      await expect(pager).toContainText("Page 3 of 3");
      await expect(names(page).last()).toHaveText(`${many} 1`);
      await expect(goTo).toHaveValue("");
      for (const outside of ["9", "0"]) {
        await goTo.fill(outside);
        await goTo.press("Enter");
        expect(await goTo.evaluate((el) => el.validationMessage)).not.toBe("");
        await expect(pager).toContainText("Page 3 of 3");
      }
      await page.screenshot({ path: "e2e/.artifacts/find-goto.png" });
      await goTo.fill("1");
      await goTo.press("Enter");
      await expect(pager).toContainText("Page 1 of 3");

      await page.route("**/api/patients?*", (route) => route.fulfill({ status: 500, json: {} }));
      await pager.getByRole("button", { name: /Next/ }).click();
      await expect(page.getByText("Unable to load patients")).toBeVisible();
      await page.unroute("**/api/patients?*");
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(pager).toContainText("Page 2 of 3");

      await names(page).first().click();
      await expect(page).toHaveURL(/\/visit/);
    } finally {
      await query(`DELETE FROM patients WHERE name LIKE $1`, [`${many} %`]);
    }
  });

  test("only roles that can open a visit can click a patient", async ({ page }) => {
    await openFind(page, "reception");
    await expect(page.locator(".find .lab-pt__open")).toHaveCount(0);
    await expect(page.locator(".find .lab-pt__go")).toHaveCount(0);
  });

  test("a failed search says so and can be retried", async ({ page }) => {
    await openFind(page, "reception");
    await page.route("**/api/patients?*", (route) => route.fulfill({ status: 500, json: {} }));
    await pick(page, page, "Sort by", "Age: oldest first");
    await expect(page.getByText("Unable to load patients")).toBeVisible();
    await page.unroute("**/api/patients?*");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(names(page)).toHaveCount(4);
  });

  test("the filters stay usable on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await openFind(page, "reception");
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    const panel = page.getByRole("dialog", { name: "Filter patients" });
    await expectTidyPanel(panel);
    await page.screenshot({ path: "e2e/.artifacts/find-filters-phone.png" });
    await panel.getByRole("button", { name: "Apply filters" }).click();
    await expect(panel).toBeHidden();
    await page.screenshot({ path: "e2e/.artifacts/find-phone.png" });
  });
});

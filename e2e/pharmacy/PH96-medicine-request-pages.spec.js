import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient, insertRow, unique } from "../helpers/builders.mjs";
import { one } from "../helpers/db.mjs";

const SHOTS = process.env.E2E_SHOTS;
const shot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
const minutesAgo = (n) => new Date(Date.now() - n * 60_000).toISOString();
const IST_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });

const patientWith = (label) => buildPatient({ name: `${label} ${unique("P")}` });
const groupOf = (page, name) => page.locator("section.lab-stage", { hasText: name });

async function buildRefill(patient, values, items) {
  const refill = await insertRow("medication_refill_requests", {
    patient_id: patient.id,
    ...values,
  });
  for (const item of items)
    await insertRow("medication_refill_request_items", { request_id: refill.id, ...item });
  return refill;
}

const statusIn = async (table, id) =>
  (await one(`SELECT status FROM ${table} WHERE id = $1`, [id])).status;

const noSidewaysScroll = async (page) =>
  expect(
    await page.locator(".gf .scroll").evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);

test("refills: approve, reject with a reason, filter and see past requests", async ({ page }) => {
  const asha = await patientWith("Asha Refill");
  const long = await buildPatient({
    name: "Venkatanarasimharajuvaripeta Subramaniam Krishnamurthy Iyer",
  });
  const first = await buildRefill(
    asha,
    { requested_at: minutesAgo(90), notes: "Running out on Friday" },
    [
      {
        medication_name: "Tab Glycomet GP 2 Forte",
        dose: "500mg",
        timing: "After food",
        quantity: 30,
      },
      { medication_name: "Inj Ryzodeg FlexTouch 100IU", dose: "14 units", quantity: 2 },
    ],
  );
  await buildRefill(
    asha,
    {
      status: "fulfilled",
      requested_at: minutesAgo(60 * 24 * 40),
      status_updated_at: minutesAgo(900),
    },
    [{ medication_name: "Tab Telma 40", quantity: 15 }],
  );
  const second = await buildRefill(long, { requested_at: minutesAgo(30) }, [
    { medication_name: "Tab Thyronorm 50mcg", timing: "Empty stomach", quantity: 100 },
  ]);

  await loginAs(page, "admin");
  await gotoReady(page, "/refills", () => page.getByText("Tab Glycomet GP 2 Forte"));
  await expect(page.getByRole("heading", { name: "Medicine refills" })).toBeVisible();
  await noSidewaysScroll(page);
  await shot(page, "refills");

  await page.getByRole("button", { name: `Approve the refill of ${asha.name}` }).click();
  await expect(groupOf(page, asha.name).getByText("Approved", { exact: true })).toBeVisible();
  expect(await statusIn("medication_refill_requests", first.id)).toBe("approved");

  await page.getByRole("button", { name: `Reject the refill of ${long.name}` }).click();
  await page.getByLabel("Reason for rejecting (optional)").fill("Out of stock");
  await shot(page, "refills-reject");
  await page.getByRole("button", { name: "Confirm reject" }).click();
  await expect(groupOf(page, long.name).getByText("Out of stock")).toBeVisible();
  expect(await statusIn("medication_refill_requests", second.id)).toBe("rejected");

  await page.getByRole("button", { name: /Fulfilled medicines given/ }).click();
  await expect(page.getByText("Tab Telma 40")).toBeVisible();
  await expect(page.getByText("Tab Thyronorm 50mcg")).toHaveCount(0);

  await page.getByRole("textbox", { name: "Search refills by patient" }).fill("nobody at all");
  await expect(page.getByText("No refills match these filters")).toBeVisible();
  await page.locator(".lab-empty").getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("Tab Glycomet GP 2 Forte")).toBeVisible();
});

test("refills: a failed save says so and a failed load can be retried", async ({ page }) => {
  const patient = await patientWith("Fail Refill");
  await buildRefill(patient, {}, [{ medication_name: "Tab Ecosprin 75", quantity: 10 }]);
  await loginAs(page, "admin");
  await gotoReady(page, "/refills", () => page.getByText("Tab Ecosprin 75"));
  await page.route("**/api/refill-requests/*", (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({ status: 500, json: { error: "Could not save this refill" } })
      : route.continue(),
  );
  await page.getByRole("button", { name: `Approve the refill of ${patient.name}` }).click();
  await expect(page.getByText("Could not save this refill")).toBeVisible();
  await expect(groupOf(page, patient.name).getByText("Pending", { exact: true })).toBeVisible();

  const list = /\/api\/refill-requests\?/;
  await page.route(list, (route) => route.fulfill({ status: 500, json: { error: "Down" } }));
  await page.goto("/refills");
  await expect(page.getByText("Unable to load refills")).toBeVisible({ timeout: 30_000 });
  await page.unroute(list);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Tab Ecosprin 75")).toBeVisible();
});

test("refills: more pages load on scroll", async ({ page }) => {
  const patient = await patientWith("Many Refills");
  for (let i = 0; i < 33; i += 1)
    await buildRefill(patient, { requested_at: minutesAgo(i + 1) }, [
      { medication_name: `Tab Paged ${i}`, quantity: 1 },
    ]);
  await loginAs(page, "admin");
  await gotoReady(page, "/refills", () => page.getByText("Tab Paged 0", { exact: true }));
  await page.getByRole("textbox", { name: "Search refills by patient" }).fill(patient.name);
  await expect(page.getByText(/of 33 requests/)).toBeAttached();
  await page.locator(".mreq-foot").scrollIntoViewIfNeeded();
  await expect(page.getByText("Showing 33 of 33 requests")).toBeAttached();
});

test("dose changes: approve with a note, reject with a reason", async ({ page }) => {
  const ravi = await patientWith("Ravi Dose");
  const meena = await patientWith("Meena Dose");
  const dose = (patient, values) =>
    insertRow("medication_dose_change_requests", {
      patient_id: patient.id,
      medication_id: unique("med"),
      medication_name: "Tab Amaryl 2mg",
      current_dose: "2mg",
      ...values,
    });
  const first = await dose(ravi, {
    patient_reason: "Sugar goes below 70 most evenings, can I take half?",
    requested_at: minutesAgo(200),
  });
  const second = await dose(meena, { medication_name: "Tab Eltroxin 75", initiated_by: "doctor" });

  await loginAs(page, "admin");
  await gotoReady(page, "/dose-change-requests", () => page.getByText(ravi.name));
  const card = (patient) => page.getByRole("article", { name: new RegExp(patient.name) });
  await shot(page, "dose");

  await card(ravi).getByLabel("Note for the patient (optional)").fill("See you Monday");
  await card(ravi).getByRole("button", { name: "Approve" }).click();
  await expect(card(ravi)).toHaveCount(0);
  const saved = await one("SELECT * FROM medication_dose_change_requests WHERE id = $1", [
    first.id,
  ]);
  expect(saved).toMatchObject({ status: "approved", doctor_note: "See you Monday" });

  await card(meena).getByRole("button", { name: "Reject" }).click();
  await card(meena).getByLabel("Reason for rejecting (optional)").fill("Not safe yet");
  await card(meena).getByRole("button", { name: "Confirm reject" }).click();
  await expect(card(meena)).toHaveCount(0);
  expect(await statusIn("medication_dose_change_requests", second.id)).toBe("rejected");

  await page.getByRole("button", { name: /^All every request/ }).click();
  await expect(card(meena).getByText("Not safe yet")).toBeVisible();
  await noSidewaysScroll(page);
  await shot(page, "dose-all");
});

test("side effects: resolve, re-open, filter by severity", async ({ page }) => {
  const kiran = await patientWith("Kiran Effect");
  const effect = (values) =>
    insertRow("patient_reported_side_effects", { patient_id: kiran.id, ...values });
  const dizzy = await effect({
    name: "Dizziness",
    severity: "warn",
    medication_name: "Tab Telma 40",
    patient_note: "Almost fell in the bathroom",
    reported_at: minutesAgo(130),
  });
  await effect({ name: "Dry mouth", severity: "common", reported_at: minutesAgo(20) });
  await effect({ name: "Old rash", severity: "uncommon", status: "resolved" });

  await loginAs(page, "admin");
  await gotoReady(page, "/side-effects", () => page.getByText("Dizziness"));
  await expect(page.getByRole("link", { name: `Chat with ${kiran.name}` })).toHaveAttribute(
    "href",
    `/reception-inbox?patient=${kiran.id}`,
  );
  await noSidewaysScroll(page);
  await shot(page, "side-effects");

  await page.getByRole("button", { name: `Mark resolved: Dizziness, ${kiran.name}` }).click();
  await expect(page.getByRole("button", { name: /Resolved \(2\)/ })).toBeVisible();
  expect(await statusIn("patient_reported_side_effects", dizzy.id)).toBe("resolved");
  await page.getByRole("button", { name: /Resolved \(2\)/ }).click();
  await page.getByRole("button", { name: `Re-open: Dizziness, ${kiran.name}` }).click();
  await expect(page.getByRole("button", { name: /Resolved \(1\)/ })).toBeVisible();
  expect(await statusIn("patient_reported_side_effects", dizzy.id)).toBe("active");

  await page.getByRole("button", { name: "Filter by severity" }).click();
  await page.getByRole("option", { name: /Warning/ }).click();
  await expect(page.getByText("Dry mouth")).toHaveCount(0);
  await expect(page.locator(".mreq-row", { hasText: "Dizziness" })).toBeVisible();
});

test("medicine collection: mark, need a reason, save, then read the reports", async ({ page }) => {
  const today = IST_DAY.format(new Date());
  const suman = await patientWith("Suman Collect");
  const other = await patientWith("Tarun Collect");
  const medicine = (patient, name, values = {}) =>
    insertRow("medications", {
      patient_id: patient.id,
      name,
      dose: "1 tab",
      frequency: "BD",
      timing: "After food",
      is_active: true,
      visit_status: "current",
      last_prescribed_date: today,
      ...values,
    });
  const glycomet = await medicine(suman, "Tab Glycomet 500", { composition: "Metformin 500mg" });
  const telma = await medicine(suman, "Tab Telma 40", { composition: "Telmisartan 40mg" });
  await medicine(other, "Tab Ecosprin 75");

  await loginAs(page, "admin");
  await gotoReady(page, "/medicine-collection", () => page.getByText(suman.name));
  await page.getByRole("button", { name: new RegExp(suman.name) }).click();
  const row = (name) => page.locator(".mcol-med", { hasText: name });
  await expect(row("Tab Glycomet 500")).toBeVisible();

  await row("Tab Glycomet 500").getByText("Given", { exact: true }).click();
  await row("Tab Telma 40").getByText("Not given", { exact: true }).click();
  await page.getByRole("button", { name: "Save collection" }).click();
  await expect(page.getByText("Choose a reason before saving.")).toBeVisible();
  await noSidewaysScroll(page);
  await shot(page, "collection");
  await page.getByRole("button", { name: "Reason for Tab Telma 40" }).click();
  await page.getByRole("option", { name: "Out of stock" }).click();
  await page.getByRole("button", { name: "Save collection" }).click();
  await expect(page.getByText(`${suman.name}: collection saved`)).toBeVisible();
  await expect(
    page.getByRole("button", { name: new RegExp(suman.name) }).getByText("Partial"),
  ).toBeVisible();
  const saved = (id) => one("SELECT * FROM medicine_collections WHERE medication_id = $1", [id]);
  expect((await saved(glycomet.id)).status).toBe("given");
  expect(await saved(telma.id)).toMatchObject({ status: "not_given", reason: "out_of_stock" });

  await page.getByRole("button", { name: new RegExp(other.name) }).click();
  await expect(row("Tab Ecosprin 75")).toBeVisible();
  await page.getByRole("button", { name: "Mark all given" }).click();
  await expect(page.getByText("1 of 1 marked")).toBeVisible();

  await page.getByRole("tab", { name: "Collection report" }).click();
  await expect(page.getByRole("row", { name: new RegExp(suman.name) })).toBeVisible();
  await shot(page, "collection-report");
  await page.getByRole("button", { name: `Collection history of ${suman.name}` }).click();
  await expect(page.getByRole("dialog").getByText("Out of stock")).toBeVisible();
  await shot(page, "collection-history");
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("tab", { name: "Not collected" }).click();
  await expect(page.getByRole("cell", { name: "Tab Telma 40" })).toBeVisible();
  await expect(page.getByText("Tab Glycomet 500")).toHaveCount(0);
});

test("the four pages fit a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loginAs(page, "admin");
  const pages = ["refills", "dose-change-requests", "side-effects", "medicine-collection"];
  for (const path of pages) {
    await gotoReady(page, `/${path}`, () => page.locator(".gf .station-bar-title"));
    await expect(page.locator(".lab-queue .ld-rows, .lab-stage .ld-rows")).toHaveCount(0);
    await noSidewaysScroll(page);
    await shot(page, `phone-${path}`);
  }
});

test("the visit page shows the same dose change card", async ({ page }) => {
  const patient = await patientWith("Visit Dose");
  const request = await insertRow("medication_dose_change_requests", {
    patient_id: patient.id,
    medication_id: unique("med"),
    medication_name: "Tab Concor 5",
    current_dose: "5mg",
    patient_reason: "Pulse feels slow",
  });
  await loginAs(page, "admin");
  const card = page.getByRole("article", { name: /Dose change request: Tab Concor 5/ });
  await gotoReady(page, `/visit?patient=${patient.id}`, () => card);
  await card.scrollIntoViewIfNeeded();
  await shot(page, "visit-dose");
  await card.getByRole("button", { name: "Approve" }).click();
  await expect(card).toHaveCount(0);
  expect(await statusIn("medication_dose_change_requests", request.id)).toBe("approved");
});

test("on a phone, choosing a patient brings their medicines into view", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const patient = await patientWith("Phone Collect");
  await insertRow("medications", {
    patient_id: patient.id,
    name: "Tab Phone 10",
    is_active: true,
    visit_status: "current",
    last_prescribed_date: IST_DAY.format(new Date()),
  });
  await loginAs(page, "pharmacy");
  await gotoReady(page, "/medicine-collection", () => page.getByText(patient.name));
  await page.getByRole("button", { name: new RegExp(patient.name) }).click();
  await expect(page.getByText("Tab Phone 10", { exact: true })).toBeInViewport();
  await noSidewaysScroll(page);
  await shot(page, "phone-collection-open");
});

test("medicine collection is as wide as the other pages and its list resizes", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  await loginAs(page, "admin");
  const widthOf = (selector) => page.locator(selector).evaluate((el) => el.offsetWidth);
  await gotoReady(page, "/refills", () => page.locator(".gf .inner"));
  const expected = await widthOf(".gf .inner");
  await gotoReady(page, "/medicine-collection", () => page.locator(".mcol-split"));
  expect(await widthOf(".gf .inner")).toBe(expected);

  const list = ".mcol-split > .ar-col:first-child";
  const handle = page.getByRole("separator", { name: "Resize the patient list" });
  const before = await widthOf(list);
  const box = await handle.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2);
  await page.mouse.up();
  expect(await widthOf(list)).toBe(before + 100);
  await shot(page, "collection-wide");
  await page.reload();
  await expect(handle).toBeVisible();
  expect(await widthOf(list)).toBe(before + 100);
  await handle.dblclick();
  expect(await widthOf(list)).toBe(before);

  await handle.press("End");
  await page.setViewportSize({ width: 1024, height: 768 });
  await noSidewaysScroll(page);
  await page.setViewportSize({ width: 900, height: 768 });
  await expect(handle).toBeHidden();
});

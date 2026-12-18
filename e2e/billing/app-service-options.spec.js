import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { pickOption } from "../helpers/pickers.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const options = await import("../../server/services/patientApp/serviceOptions.js");
const requests = await import("../../server/services/patientApp/serviceRequests.js");

const tag = crypto.randomBytes(3).toString("hex");
const XRAY = `ASO X-RAY CHEST PA ${tag}`;
const ABI = `ASO ABI ${tag}`;
const seed = {};

const indiaDay = (offset) =>
  new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA", {
    timeZone: "Asia/Kolkata",
  });
// Next open day (not a Sunday) at least `offset` days ahead.
const openDay = (offset) => {
  for (let d = offset; ; d += 1) {
    const day = indiaDay(d);
    if (new Date(`${day}T00:00:00Z`).getUTCDay() !== 0) return day;
  }
};
const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

const rejects = (work, message) => expect(work()).rejects.toMatchObject({ status: 400, message });

test.describe.serial("App service options", () => {
  test.beforeAll(async () => {
    const api = await apiAs("admin");
    const post = async (path, data) => {
      const response = await api.post(`/api/billing/master/${path}`, { data });
      expect(response.status(), `${path} ${JSON.stringify(data)}`).toBe(201);
      return response.json();
    };
    const group = await post("groups", { code: `ASOG_${tag}`, name: `ASO Radiology ${tag}` });
    const sub = await post("subgroups", { group_id: group.id, code: `ASOS_${tag}`, name: "X-ray" });
    seed.xrayItem = await post("items", {
      code: `ASOX_${tag}`,
      name: XRAY,
      subgroup_id: sub.id,
      base_price: 300,
      kind: "other",
    });
    seed.abiItem = await post("items", {
      code: `ASOA_${tag}`,
      name: ABI,
      subgroup_id: sub.id,
      base_price: 500,
      kind: "other",
    });
    await api.dispose();
    seed.patient = await buildPatient({ name: `ASO Patient ${tag}` });
    seed.other = await buildPatient({ name: `ASO Other ${tag}` });
  });

  test.afterAll(async () => {
    await query(`DELETE FROM app_service_requests WHERE patient_id = ANY($1)`, [
      [seed.patient?.id, seed.other?.id].filter(Boolean),
    ]);
    await query(`DELETE FROM app_service_options WHERE name LIKE $1 OR service_item_id = ANY($2)`, [
      `%${tag}%`,
      [seed.xrayItem?.id, seed.abiItem?.id].filter(Boolean),
    ]);
    await query(`UPDATE app_service_options SET is_active = FALSE WHERE service_id = 'homecare'`);
    await query(`DELETE FROM patients WHERE id = ANY($1)`, [
      [seed.patient?.id, seed.other?.id].filter(Boolean),
    ]);
  });

  test("admin API validates and saves options for each service", async () => {
    const api = await apiAs("reception_admin");
    const create = (data) => api.post("/api/app-service-options", { data });

    const noItem = await create({ service_id: "xray", name: `Bare ${tag}` });
    expect(noItem.status()).toBe(400);
    expect((await noItem.json()).error).toMatch(/billing master/);

    const xray = await create({
      service_id: "xray",
      name: `X-ray chest ${tag}`,
      service_item_id: seed.xrayItem.id,
      is_active: true,
    });
    expect(xray.status()).toBe(201);
    seed.xray = await xray.json();
    expect(seed.xray).toMatchObject({ price: null, item_price: 300, plan: "single" });

    const twice = await create({
      service_id: "xray",
      name: `Again ${tag}`,
      service_item_id: seed.xrayItem.id,
    });
    expect(twice.status()).toBe(409);

    seed.machine = await (
      await create({
        service_id: "machine",
        name: ABI,
        service_item_id: seed.abiItem.id,
        is_active: true,
      })
    ).json();

    seed.mri = await (
      await create({ service_id: "mri", name: `MRI brain ${tag}`, is_active: true })
    ).json();
    expect(seed.mri.price).toBeNull();

    seed.physioPack = await (
      await create({
        service_id: "physio",
        name: `10 sessions ${tag}`,
        plan: "package",
        sessions: 10,
        price: 4500,
        is_active: true,
      })
    ).json();
    expect(seed.physioPack).toMatchObject({ plan: "package", sessions: 10, price: 4500 });

    const { rows: seeded } = await query(
      `SELECT id, name FROM app_service_options WHERE service_id = 'homecare' AND plan = 'group'`,
    );
    const nursing = seeded.find((r) => r.name === "Nursing at home");
    expect(nursing).toBeTruthy();
    seed.nursing = nursing;

    const nested = await create({
      service_id: "homecare",
      name: `Nested ${tag}`,
      plan: "group",
      parent_id: nursing.id,
    });
    expect(nested.status()).toBe(400);

    const wrongService = await create({
      service_id: "physio",
      name: `Wrong parent ${tag}`,
      parent_id: nursing.id,
    });
    expect(wrongService.status()).toBe(400);

    seed.injectionPack = await (
      await create({
        service_id: "homecare",
        name: `Injection 7 days ${tag}`,
        plan: "package",
        sessions: 7,
        price: 2100,
        parent_id: nursing.id,
        is_active: true,
      })
    ).json();
    expect(seed.injectionPack.parent_id).toBe(nursing.id);

    const off = await api.patch(`/api/app-service-options/${seed.mri.id}`, {
      data: { is_active: false },
    });
    expect((await off.json()).is_active).toBe(false);
    await api.patch(`/api/app-service-options/${seed.mri.id}`, { data: { is_active: true } });

    const desk = await apiAs("reception");
    expect((await desk.get("/api/app-service-options")).status()).toBe(403);
    await desk.dispose();
    await api.dispose();
  });

  test("the app catalogue lists active options with master prices", async () => {
    await query(`UPDATE app_service_options SET is_active = TRUE WHERE id = $1`, [seed.nursing.id]);
    const catalog = await options.catalogFor(seed.patient.id);
    const xray = catalog.xray.find((o) => o.id === seed.xray.id);
    expect(xray.price).toBe(300);
    expect(catalog.machine.find((o) => o.id === seed.machine.id).price).toBe(500);
    expect(catalog.mri.find((o) => o.id === seed.mri.id).price).toBeNull();
    const nursing = catalog.homecare.find((o) => o.id === seed.nursing.id);
    expect(nursing.plan).toBe("group");
    expect(nursing.children.map((c) => c.id)).toContain(seed.injectionPack.id);
    expect(catalog.homecare.some((o) => o.name === "MO at home")).toBe(false);
  });

  test("requests are checked against the option and keep its name and price", async () => {
    const start = openDay(3);
    const end = openDay(10);
    const pid = seed.patient.id;

    const older = await requests.createServiceRequest(pid, { serviceId: "xray", date: start });
    expect(older).toMatchObject({ status: "pending", option_id: null, plan: null });
    await query(`DELETE FROM app_service_requests WHERE id = $1`, [older.id]);
    await rejects(
      () =>
        requests.createServiceRequest(pid, {
          serviceId: "mri",
          date: start,
          optionId: seed.xray.id,
        }),
      "That option is no longer offered. Pick another.",
    );
    await rejects(
      () =>
        requests.createServiceRequest(pid, {
          serviceId: "homecare",
          date: start,
          optionId: seed.nursing.id,
        }),
      "That option is no longer offered. Pick another.",
    );
    await rejects(
      () =>
        requests.createServiceRequest(pid, {
          serviceId: "xray",
          date: start,
          optionId: seed.xray.id,
          endDate: end,
        }),
      "Only a package has an end date.",
    );
    await rejects(
      () =>
        requests.createServiceRequest(pid, {
          serviceId: "physio",
          date: start,
          optionId: seed.physioPack.id,
        }),
      "Choose when the package ends.",
    );
    await rejects(
      () =>
        requests.createServiceRequest(pid, {
          serviceId: "physio",
          date: end,
          optionId: seed.physioPack.id,
          endDate: start,
        }),
      "The end date must be on or after the start date.",
    );

    const xray = await requests.createServiceRequest(pid, {
      serviceId: "xray",
      date: start,
      optionId: seed.xray.id,
    });
    expect(xray).toMatchObject({
      option_name: `X-ray chest ${tag}`,
      plan: "single",
      end_date: null,
      quoted_price: 300,
    });

    const machine = await requests.createServiceRequest(pid, {
      serviceId: "machine",
      date: start,
      optionId: seed.machine.id,
    });
    expect(machine.service_name).toBe("Machine tests");

    const physio = await requests.createServiceRequest(pid, {
      serviceId: "physio",
      date: start,
      optionId: seed.physioPack.id,
      endDate: end,
    });
    expect(physio).toMatchObject({ plan: "package", end_date: end, quoted_price: 4500 });

    const care = await requests.createServiceRequest(seed.other.id, {
      serviceId: "homecare",
      date: start,
      optionId: seed.injectionPack.id,
      endDate: end,
    });
    expect(care.option_name).toBe(`Nursing at home · Injection 7 days ${tag}`);
    seed.care = care;

    await query(`UPDATE app_service_options SET price = 9999 WHERE id = $1`, [seed.physioPack.id]);
    const kept = await one(
      `SELECT quoted_price::float8 AS p FROM app_service_requests WHERE id = $1`,
      [physio.id],
    );
    expect(kept.p).toBe(4500);

    const later = openDay(daysBetween(indiaDay(0), start) + 5);
    const moved = await requests.changeServiceDate(pid, physio.id, later);
    expect(daysBetween(moved.requested_date, moved.end_date)).toBe(daysBetween(start, end));
    seed.physio = moved;
  });

  test("staff list filters by plan and kind and sorts on the server", async () => {
    const desk = await apiAs("reception");
    const list = async (params) => {
      const response = await desk.get("/api/service-requests", { params });
      expect(response.status()).toBe(200);
      return (await response.json()).items.filter((r) =>
        [seed.patient.id, seed.other.id].includes(r.patient_id),
      );
    };
    const packages = await list({ plan: "package" });
    expect(packages.map((r) => r.id).sort()).toEqual([seed.physio.id, seed.care.id].sort());
    expect(packages.every((r) => r.plan === "package" && r.end_date)).toBe(true);

    const therapy = await list({ category: "therapy" });
    expect(therapy.length).toBe(2);
    expect(await list({ category: "doctor" })).toEqual([]);

    const byName = await list({ sort: "patient", dir: "asc" });
    expect(byName.map((r) => r.patient_name)).toEqual(
      [...byName.map((r) => r.patient_name)].sort(),
    );
    const byNameDesc = await list({ sort: "patient", dir: "desc" });
    expect(byNameDesc[0].patient_name).toBe(`ASO Patient ${tag}`);

    const window = await list({ from: seed.physio.requested_date, to: seed.physio.requested_date });
    expect(window.map((r) => r.id)).toEqual([seed.physio.id]);

    const lab = await apiAs("lab_admin");
    const scans = (
      await (
        await lab.get("/api/service-requests", { params: { team: "lab", sort: "service" } })
      ).json()
    ).items.filter((r) => r.patient_id === seed.patient.id);
    expect(scans.map((r) => r.service_name)).toEqual(["Machine tests", "X-ray"]);
    await lab.dispose();
    await desk.dispose();
  });

  test("settings page shows each service list and adds an option in a group", async ({ page }) => {
    await loginAs(page, "reception_admin");
    await gotoReady(page, "/settings/app/xray", () =>
      page.getByRole("heading", { name: "X-ray", exact: true }),
    );
    const xrayTable = page.getByRole("table", { name: "X-ray options" });
    await expect(
      xrayTable.getByRole("row").filter({ hasText: `X-ray chest ${tag}` }),
    ).toContainText("₹300");

    await page.getByRole("link", { name: "Home care" }).click();
    const table = page.getByRole("table", { name: "Home care options" });
    await expect(
      table.getByRole("row").filter({ hasText: `Injection 7 days ${tag}` }),
    ).toContainText("Package · 7 sessions");
    await page.getByRole("button", { name: "Add an option under Nursing at home" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(`Patient care day ${tag}`);
    await dialog.getByLabel("Price (₹)").fill("800");
    await expect(dialog.getByRole("button", { name: /^Inside group/ })).toContainText(
      "Nursing at home",
    );
    await dialog.getByRole("button", { name: "Add option" }).click();
    await expect(
      table.getByRole("row").filter({ hasText: `Patient care day ${tag}` }),
    ).toContainText("₹800");
    const saved = await one(
      `SELECT parent_id, plan, price::float8 AS price FROM app_service_options WHERE name = $1`,
      [`Patient care day ${tag}`],
    );
    expect(saved).toEqual({ parent_id: seed.nursing.id, plan: "single", price: 800 });
  });

  test("the old address redirects and the order is set by dragging", async ({ page }) => {
    const shots = process.env.ASO_SHOTS;
    const shot = async (name) => {
      if (!shots) return;
      await page.waitForTimeout(350);
      await page.screenshot({ path: `${shots}/${name}.png` });
    };
    const names = [`Alpha ${tag}`, `Beta ${tag}`, `Gamma ${tag}`];
    for (const name of names) {
      await options.createOption(
        { service_id: "mri", name, is_active: true, price: name.startsWith("Beta") ? 6500 : null },
        null,
      );
    }
    const stored = async () =>
      (
        await query(
          `SELECT name FROM app_service_options WHERE service_id = 'mri' AND name LIKE $1
            ORDER BY sort_order, lower(name), id`,
          [`%${tag}%`],
        )
      ).rows.map((r) => r.name.split(" ")[0]);
    const before = await stored();

    await loginAs(page, "reception_admin");
    await gotoReady(page, "/settings/app-offers/mri", () =>
      page.getByRole("heading", { name: "MRI scan", exact: true }),
    );
    await expect(page).toHaveURL(/\/settings\/app\/mri$/);
    const table = page.getByRole("table", { name: "MRI scan options" });
    const row = (name) => table.getByRole("row").filter({ hasText: `${name} ${tag}` });
    await expect(row("Gamma")).toBeVisible();
    await shot("list-mri");

    // Drag Gamma above Alpha.
    const from = await row("Gamma").boundingBox();
    const to = await row("Alpha").boundingBox();
    await page.mouse.move(from.x + 240, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 240, from.y - 10, { steps: 5 });
    await page.mouse.move(from.x + 240, to.y + to.height / 2 - 4, { steps: 8 });
    await shot("dragging");
    const saved = page.waitForResponse((r) => r.url().endsWith("/app-service-options/order"));
    await page.mouse.up();
    expect((await saved).status()).toBe(200);
    await expect(page.getByText(/^Order saved: Gamma/).first()).toBeVisible();
    const dragged = await stored();
    expect(before.indexOf("Gamma")).toBeGreaterThan(before.indexOf("Alpha"));
    expect(dragged.indexOf("Gamma")).toBeLessThan(dragged.indexOf("Alpha"));

    const moved = page.waitForResponse((r) => r.url().endsWith("/app-service-options/order"));
    await page.getByRole("button", { name: `Move Gamma ${tag} down` }).focus();
    await page.keyboard.press("Enter");
    expect((await moved).status()).toBe(200);
    expect((await stored()).indexOf("Gamma")).toBeGreaterThan(dragged.indexOf("Gamma"));

    await expect(options.reorderOptions({ service_id: "mri", ids: [1] })).rejects.toMatchObject({
      status: 409,
    });

    // Switch, edit and delete popups.
    await row("Beta").getByRole("switch").click();
    await expect(row("Beta").getByRole("switch")).toHaveAttribute("aria-checked", "false");
    await page.getByRole("button", { name: `Edit Beta ${tag}` }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Price (₹)")).toHaveValue("6500");
    await dialog.getByLabel("Price (₹)").fill("7000");
    await shot("dialog-edit-mri");
    await page.mouse.click(5, 5);
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(row("Beta")).toContainText("₹7,000");
    await page.getByRole("button", { name: `Delete Beta ${tag}` }).click();
    const ask = page.getByRole("alertdialog");
    await shot("dialog-delete");
    await ask.getByRole("button", { name: "Cancel" }).click();
    await expect(row("Beta")).toBeVisible();
    await page.getByRole("button", { name: `Delete Beta ${tag}` }).click();
    await ask.getByRole("button", { name: "Delete" }).click();
    await expect(row("Beta")).toHaveCount(0);

    // A group moves with its options.
    await page.getByRole("link", { name: "Home care" }).click();
    const home = page.getByRole("table", { name: "Home care options" });
    await expect(home).toBeVisible();
    await shot("list-homecare");
    const groupSaved = page.waitForResponse((r) => r.url().endsWith("/app-service-options/order"));
    const group = home.getByRole("row").filter({ hasText: "Nursing at home" }).first();
    await group.getByRole("button", { name: "Move Nursing at home up" }).focus();
    await page.keyboard.press("Enter");
    expect((await groupSaved).status()).toBe(200);
    await expect(home.locator("tbody").first()).toContainText(`Patient care day ${tag}`);

    if (!shots) return;
    await page.getByRole("button", { name: "Add group or option" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Inside group/ })
      .click();
    await shot("dialog-add-homecare");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.getByRole("link", { name: "X-ray" }).click();
    await page.getByRole("button", { name: "Add test" }).click();
    await page.getByLabel("Find the test in the billing master").fill("ASO");
    await page.waitForTimeout(1200);
    await shot("dialog-add-xray");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: `Edit X-ray chest ${tag}` }).click();
    await shot("dialog-edit-xray");
    await page.keyboard.press("Escape");
    await page.getByRole("link", { name: "Booking offers" }).click();
    await page.waitForTimeout(800);
    await shot("list-offers");
    await page.getByRole("button", { name: "Add offer" }).click();
    await shot("dialog-add-offer");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 390, height: 800 });
    await page.getByRole("link", { name: "Home care" }).click();
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: "Edit Nursing at home" }).scrollIntoViewIfNeeded();
    await shot("phone-homecare");
    await page.getByRole("button", { name: "Add group or option" }).click();
    await shot("phone-dialog");
  });

  test("an X-ray takes an app price, and an empty one goes back to the catalogue", async ({
    page,
  }) => {
    const shots = process.env.ASO_SHOTS;
    const shot = async (name) => {
      if (!shots) return;
      await page.waitForTimeout(350);
      await page.screenshot({ path: `${shots}/${name}.png` });
    };
    const xrayFor = async () =>
      (await options.catalogFor(seed.other.id)).xray.find((o) => o.id === seed.xray.id).price;
    const name = `X-ray chest ${tag}`;

    await loginAs(page, "reception_admin");
    await gotoReady(page, "/settings/app/xray", () =>
      page.getByRole("heading", { name: "X-ray", exact: true }),
    );
    const row = page.getByRole("row").filter({ hasText: name });
    await expect(row).toContainText("Catalogue price");

    // Hold the save so the loading state can be seen.
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route("**/api/app-service-options/*", async (route) => {
      if (route.request().method() === "PATCH") await held;
      await route.continue();
    });
    await page.getByRole("button", { name: `Edit ${name}` }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Price in the app (₹)")).toHaveValue("");
    await dialog.getByLabel("Price in the app (₹)").fill("250");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(dialog.getByRole("button", { name: "Saving…" })).toBeDisabled();
    await expect(page.locator(".savingbar")).toHaveCount(1);
    await shot("xray-saving");
    release();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(".savingbar")).toHaveCount(0);
    await expect(page.getByText(`Saved ${name}`)).toBeVisible();
    await expect(row).toContainText("₹250");
    await expect(row).toContainText("Catalogue ₹300");
    await shot("xray-price");
    expect(await xrayFor()).toBe(250);
    const picked = await options.optionForRequest("xray", seed.xray.id, seed.other.id);
    expect(picked.price).toBe(250);

    await page.getByRole("button", { name: `Edit ${name}` }).click();
    await dialog.getByLabel("Price in the app (₹)").fill("");
    await shot("xray-dialog");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toContainText("Catalogue price");
    expect(await xrayFor()).toBe(300);
  });

  test("accepting a package books it on /ghm with the option and dates in the note", async () => {
    const desk = await apiAs("reception");
    const response = await desk.post(`/api/service-requests/${seed.physio.id}/accept`, {
      data: { visit_type: "OPD" },
    });
    expect(response.status(), await response.text()).toBe(200);
    const { appointment_id } = await response.json();
    const booking = await one(`SELECT notes FROM appointments WHERE id = $1`, [appointment_id]);
    expect(booking.notes).toContain(`Physiotherapy — 10 sessions ${tag}`);
    expect(booking.notes).toContain(
      `package ${seed.physio.requested_date} → ${seed.physio.end_date}`,
    );
    expect(booking.notes).toContain("₹4500");
    await query(`UPDATE app_service_requests SET appointment_id = NULL WHERE id = $1`, [
      seed.physio.id,
    ]);
    await query(`DELETE FROM appointments WHERE id = $1`, [appointment_id]);
    await query(`UPDATE app_service_requests SET status = 'pending' WHERE id = $1`, [
      seed.physio.id,
    ]);
    await desk.dispose();
  });

  test("desk requests table filters by plan and sorts by column", async ({ page }) => {
    await loginAs(page, "reception");
    await gotoReady(page, "/desk-requests?tab=services", () =>
      page.getByRole("table", { name: "Booking requests from the app" }),
    );
    const table = page.getByRole("table", { name: "Booking requests from the app" });
    await page.getByRole("textbox", { name: "Search patients" }).fill(tag);
    await expect(table.getByRole("row").filter({ hasText: tag })).toHaveCount(2);
    await expect(
      table.getByRole("row").filter({ hasText: `Injection 7 days ${tag}` }),
    ).toContainText("Package to");

    const patientHeader = table.getByRole("columnheader", { name: /Patient/ });
    await expect(patientHeader).toHaveAttribute("aria-sort", "none");
    await patientHeader.getByRole("button").click();
    await expect(patientHeader).toHaveAttribute("aria-sort", "ascending");
    const names = table.locator("tbody tr td:first-child strong");
    await expect(names.first()).toHaveText(`ASO Other ${tag}`);
    await patientHeader.getByRole("button").click();
    await expect(patientHeader).toHaveAttribute("aria-sort", "descending");
    await expect(names.first()).toHaveText(`ASO Patient ${tag}`);

    const filterPlan = async (plan) => {
      await page.getByRole("button", { name: /^Filters/ }).click();
      const popup = page.getByRole("dialog", { name: "Filter requests" });
      await pickOption(popup, "Plan", plan);
      await popup.getByRole("button", { name: "Apply filters" }).click();
    };
    await filterPlan("One day");
    await expect(table.getByText("No requests match these filters.")).toBeVisible();
    await filterPlan("Package");
    await expect(table.getByRole("row").filter({ hasText: tag })).toHaveCount(2);
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(page.getByRole("textbox", { name: "Search patients" })).toHaveValue("");
  });
});

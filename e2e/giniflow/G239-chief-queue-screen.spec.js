import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { query, one } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { CONSULTANTS, USERS } from "../fixtures/data.mjs";
import { orderQueue, placeBefore } from "../../shared/chiefQueue.js";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = crypto.randomBytes(3).toString("hex");
const CHIEF = CONSULTANTS.banshali.id;
const OTHER = CONSULTANTS.rahul.id;
const made = [];
const staff = [];
let day;
let chiefsBefore;
let coordinator;
let display;

async function seed(label, options = {}) {
  const { token = null, minutes = 0, doctor = CHIEF, status = "checked_in", mo = null } = options;
  const name = options.name ?? `G239 ${label} ${tag}`;
  const fileNo = `G239${label}-${tag}`;
  const patient = (
    await one(
      `INSERT INTO patients (name, file_no, age, sex) VALUES ($1, $2, 58, 'Female') RETURNING id`,
      [name, fileNo],
    )
  ).id;
  const visit = (
    await one(
      `INSERT INTO giniflow_visits (patient_id, visit_date, assigned_doctor_id, assigned_sd_id,
                                    rx_mo_id, current_status, token_no)
       VALUES ($1, $2::date, $3, $3, $4, $5, $6) RETURNING id`,
      [patient, day, doctor, mo, status, token],
    )
  ).id;
  if (status !== "booked")
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
       VALUES ($1, 'checked_in', 'reception', $2::date + TIME '03:00' + $3 * INTERVAL '1 minute')`,
      [visit, day, minutes],
    );
  made.push({ patient, visit });
  return { id: visit, name, fileNo };
}

async function clear() {
  const visits = made.map((m) => m.visit);
  const patients = made.map((m) => m.patient);
  made.length = 0;
  if (!visits.length) return;
  await query(`DELETE FROM audit_log WHERE action LIKE 'chief_queue_%'`);
  for (const table of ["giniflow_visit_events", "giniflow_visit_steps"])
    await query(`DELETE FROM ${table} WHERE visit_id = ANY($1::uuid[])`, [visits]);
  await query(`DELETE FROM giniflow_visits WHERE id = ANY($1::uuid[])`, [visits]);
  await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [patients]);
}

const read = async (api, path = "/api/queue-screen") => {
  const response = await api.get(path);
  expect(response.status()).toBe(200);
  return response.json();
};
const mine = (rows) => rows.filter((r) => made.some((m) => m.visit === r.visitId));
const waiting = async () => mine((await read(display)).waiting).map((r) => r.visitId);
const tokenBox = (page, patient) =>
  page.locator(`[data-visit="${patient.id}"]`).getByRole("textbox", { name: /^Token for/ });
const ids = (...patients) => patients.map((p) => p.id);
const stage = (visit, value, api = coordinator) =>
  api.patch(`/api/queue-screen/visits/${visit}/stage`, { data: { stage: value } });
const place = (visit, beforeVisitId, api = coordinator) =>
  api.patch(`/api/queue-screen/visits/${visit}/place`, { data: { beforeVisitId } });

test.beforeAll(async () => {
  day = (await one(`SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS d`)).d;
  chiefsBefore = (await query(`SELECT id FROM doctors WHERE is_chief`)).rows.map((r) => r.id);
  await query(`UPDATE doctors SET is_chief = (id = $1)`, [CHIEF]);
  coordinator = await apiAs("coordinator");
  display = await apiAs("queue_display");
});
test.afterEach(clear);
test.afterAll(async () => {
  await query(`DELETE FROM app_kv WHERE key = 'chief_queue_current_token'`);
  await query(`DELETE FROM doctors WHERE id = ANY($1::int[])`, [staff]);
  await query(`UPDATE doctors SET is_chief = (id = ANY($1::int[]))`, [chiefsBefore]);
  await coordinator.dispose();
  await display.dispose();
});

test.describe("G239 ordering rules", () => {
  const row = (visitId, token, minute, extra = {}) => ({
    visitId,
    token,
    arrivedAt: new Date(Date.UTC(2027, 0, 1, 4, minute)).toISOString(),
    position: null,
    moved: false,
    ...extra,
  });
  const names = (rows) => orderQueue(rows).map((r) => r.visitId);
  const saved = (rows) => rows.map((r, i) => ({ ...r, position: i + 1 }));

  test("token first, same token by arrival, no token last, emergency on top", () => {
    const rows = [
      row("none2", null, 2),
      row("none1", null, 1),
      row("t7late", 7, 9),
      row("t7", 7, 3),
      row("t2", 2, 8),
      row("t0", 0, 20),
    ];
    expect(names(rows)).toEqual(["t0", "t2", "t7", "t7late", "none1", "none2"]);
  });

  test("a later arrival keeps the patient moved by hand where they were put", () => {
    const placed = saved(
      placeBefore(orderQueue([row("t3", 3, 1), row("t8", 8, 2), row("t50", 50, 3)]), "t50", "t3"),
    );
    expect(names([...placed, row("t5", 5, 9)])).toEqual(["t50", "t3", "t5", "t8"]);
    expect(names([...placed, row("t1", 1, 9)])).toEqual(["t50", "t1", "t3", "t8"]);
    expect(names([...placed, row("t0", 0, 9)])).toEqual(["t0", "t50", "t3", "t8"]);
    expect(names([...placed, row("none", null, 9)])).toEqual(["t50", "t3", "t8", "none"]);
  });
});

test.describe("G239 queue API", () => {
  test("lists only the Chief's arrived patients, with only what the screen shows", async () => {
    const a = await seed("A", { token: 4, mo: CONSULTANTS.beant.id });
    const two = await seed("Two", { token: null, doctor: OTHER });
    await query(
      `INSERT INTO giniflow_visit_consults (visit_id, side, doctor_id) VALUES ($1, 'chief', $2)`,
      [two.id, CHIEF],
    );
    await seed("Other", { token: 1, doctor: OTHER });
    await seed("Booked", { token: 2, status: "booked" });
    await seed("Gone", { token: 3, status: "exited" });
    expect(await waiting()).toEqual(ids(a, two));
    const [first] = mine((await read(display)).waiting);
    expect(Object.keys(first).sort()).toEqual([
      "fileNo",
      "moName",
      "name",
      "sex",
      "token",
      "visitId",
    ]);
    expect(first.moName).toBe(CONSULTANTS.beant.name);
  });

  test("moves, manual order, token change and reset; the real visit never changes", async () => {
    const a = await seed("A", { token: 1, minutes: 1 });
    const b = await seed("B", { token: 2, minutes: 2 });
    const c = await seed("C", { token: 3, minutes: 3 });
    const snapshot = () =>
      query(
        `SELECT id, current_status, token_no, queue_position, updated_at,
                (SELECT count(*) FROM giniflow_visit_events e WHERE e.visit_id = v.id) AS events
           FROM giniflow_visits v WHERE id = ANY($1::uuid[]) ORDER BY id`,
        [ids(a, b, c)],
      ).then((r) => r.rows);
    const before = await snapshot();

    expect((await place(c.id, a.id)).status()).toBe(200);
    expect(await waiting()).toEqual(ids(c, a, b));
    expect((await place(a.id, null)).status()).toBe(200);
    expect(await waiting()).toEqual(ids(c, b, a));

    for (const next of ["with_doctor", "done", "waiting"])
      expect((await stage(c.id, next)).status()).toBe(200);
    expect((await stage(c.id, "rx_explain")).status()).toBe(400);
    expect((await stage(b.id, "with_doctor")).status()).toBe(200);
    expect(mine((await read(display)).withDoctor).map((r) => r.visitId)).toEqual([b.id]);
    expect((await place(b.id, c.id)).status()).toBe(200);
    expect(await waiting()).toHaveLength(3);
    expect(await snapshot()).toEqual(before);

    expect((await coordinator.delete("/api/queue-screen/order")).status()).toBe(200);
    expect(await waiting()).toEqual(ids(a, b, c));

    await place(c.id, a.id);
    await query(
      `UPDATE giniflow_visits SET token_no = 9, token_set_at = NOW() + INTERVAL '1 second' WHERE id = $1`,
      [c.id],
    );
    expect(await waiting()).toEqual(ids(a, b, c));

    const { n } = await one(
      `SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'chief_queue_%' AND doctor_id = $1`,
      [USERS.coordinator.id],
    );
    expect(n).toBe(9);
  });

  test("bad requests are refused with a reason", async () => {
    const a = await seed("A", { token: 1 });
    const other = await seed("Other", { doctor: OTHER });
    expect((await stage(other.id, "done")).status()).toBe(409);
    expect((await place(a.id, other.id)).status()).toBe(409);
    expect((await stage(a.id, "pharmacy")).status()).toBe(400);
    expect((await stage("nope", "done")).status()).toBe(400);
  });

  test("the screen login is read-only and reception cannot manage", async () => {
    const a = await seed("A", { token: 1 });
    expect((await stage(a.id, "done", display)).status()).toBe(403);
    expect((await place(a.id, null, display)).status()).toBe(403);
    expect((await display.delete("/api/queue-screen/order")).status()).toBe(403);
    for (const path of [
      "/api/queue-screen/manage",
      "/api/giniflow/board",
      `/api/giniflow/visits/${a.id}/timeline`,
      "/api/patients",
    ])
      expect((await display.get(path)).status(), path).toBe(403);
    const reception = await apiAs("reception");
    expect((await stage(a.id, "done", reception)).status()).toBe(403);
    expect((await reception.get("/api/queue-screen")).status()).toBe(403);
    await reception.dispose();
  });
});

test.describe("G239 pages", () => {
  const column = (page, name) => page.getByRole("region", { name });

  test("a drag and a button both reach the open TV screen without a reload", async ({
    browser,
  }) => {
    const a = await seed("Anu", { token: 11, minutes: 1, mo: CONSULTANTS.beant.id });
    const b = await seed("Bela", { token: 11, minutes: 2 });
    const c = await seed("Charu", { minutes: 3 });
    const tvContext = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const deskContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const tv = await tvContext.newPage();
    const desk = await deskContext.newPage();
    await loginAs(tv, "queue_display");
    await loginAs(desk, "coordinator");
    await gotoReady(tv, "/", () => tv.getByRole("rowheader", { name: a.name }));
    await expect(tv).toHaveURL(/\/queue-screen$/);
    await expect(tv.getByRole("button")).toHaveCount(3);
    await expect(tv.getByRole("heading", { level: 1 })).toHaveText("Gini Advanced Care Hospital");
    const current = tv.getByLabel("Current token number").locator("strong");
    await expect(current).toHaveText("—");
    await expect(column(tv, "Now with doctor")).toHaveCount(0);
    await tv.screenshot({ path: "e2e/.artifacts/G239-tv-none.png" });
    await gotoReady(desk, "/queue-screen/manage", () => desk.getByText(a.name));
    await tv.evaluate(() => {
      window.stillOpen = true;
    });

    await desk
      .locator(`[data-visit="${a.id}"]`)
      .dragTo(column(desk, "With doctor"), { targetPosition: { x: 60, y: 120 } });
    await expect(column(tv, "Now with doctor")).toContainText(a.name, { timeout: 5000 });
    await expect(column(tv, "Now with doctor")).toContainText("11");
    await expect(current).toHaveText("11");

    await desk
      .locator(`[data-visit="${c.id}"]`)
      .dragTo(desk.locator(`[data-visit="${b.id}"]`), { targetPosition: { x: 60, y: 5 } });
    await expect(tv.getByRole("rowheader")).toHaveText([c.name, b.name], { timeout: 5000 });

    await expect(desk.getByLabel("Current token number").locator("strong")).toHaveText("11");
    await expect(tokenBox(desk, b)).toHaveValue("11");
    await expect(desk.getByText("Prescription explain")).toHaveCount(0);
    await desk.screenshot({ path: "e2e/.artifacts/G239-manage.png" });
    await expect(tv.getByRole("row", { name: b.name }).getByRole("cell").last()).toHaveText("");
    const rxMo = await one(
      `INSERT INTO doctors (name, short_name, role, is_active) VALUES ($1, $1, 'rx_mo', true)
       RETURNING id, name`,
      [`Dr G239 MO ${tag}`],
    );
    staff.push(rxMo.id);
    const assigned = await coordinator.patch(`/api/giniflow/triage/${b.id}`, {
      data: { rxMoId: rxMo.id },
    });
    expect(assigned.status(), await assigned.text()).toBe(200);
    await expect(tv.getByRole("row", { name: b.name }).getByRole("cell").last()).toHaveText(
      rxMo.name,
      { timeout: 5000 },
    );
    await tv.screenshot({ path: "e2e/.artifacts/G239-tv-no-rx.png" });
    const button = desk.getByRole("button", { name: `Done: ${a.name}` });
    await button.focus();
    await desk.keyboard.press("Enter");
    await expect(column(tv, "Now with doctor")).toHaveCount(0, { timeout: 5000 });
    await expect(current).toHaveText("—");
    await desk.getByRole("button", { name: `Move up: ${b.name}` }).click();
    await expect(tv.getByRole("rowheader")).toHaveText([b.name, c.name], { timeout: 5000 });

    const late = await seed("Late", { token: 0, minutes: 9 });
    await expect(tv.getByRole("rowheader").first()).toHaveText(late.name, { timeout: 8000 });
    expect(await tv.evaluate(() => window.stillOpen)).toBe(true);
    await tvContext.close();
    await deskContext.close();
  });

  test("a token typed on the card is saved and becomes the current token with the doctor", async ({
    page,
  }) => {
    const a = await seed("Typed", { minutes: 1 });
    const b = await seed("Shared", { minutes: 2, doctor: CONSULTANTS.beant.id });
    await query(
      `INSERT INTO giniflow_visit_consults (visit_id, doctor_id, side) VALUES ($1, $2, 'chief')`,
      [b.id, CHIEF],
    );
    const other = await seed("Other", { doctor: CONSULTANTS.beant.id });
    const token = (visit, value, api = coordinator) =>
      api.patch(`/api/queue-screen/visits/${visit}/token`, { data: { token: value } });
    expect((await token(b.id, 3)).status()).toBe(200);
    expect((await token(other.id, 3)).status()).toBe(409);
    expect((await token(a.id, -1)).status()).toBe(400);
    expect((await token(a.id, 3, display)).status()).toBe(403);

    await loginAs(page, "coordinator");
    await gotoReady(page, "/queue-screen/manage", () => tokenBox(page, a));
    const current = page.getByLabel("Current token number").locator("strong");
    await tokenBox(page, a).fill("27");
    await page.getByRole("button", { name: `With doctor: ${a.name}` }).click();
    await expect(current).toHaveText("27");
    await expect(column(page, "With doctor").getByText(a.name)).toBeVisible();
    const saved = await one(`SELECT token_no, current_status FROM giniflow_visits WHERE id = $1`, [
      a.id,
    ]);
    expect(saved).toEqual({ token_no: 27, current_status: "checked_in" });

    await tokenBox(page, a).fill("31");
    await tokenBox(page, a).press("Enter");
    await expect(current).toHaveText("31");
    await expect(tokenBox(page, a)).toBeEnabled();
    await tokenBox(page, a).fill("abc");
    await tokenBox(page, a).press("Enter");
    await expect(page.getByRole("alert").first()).toBeVisible();
    await page.screenshot({ path: "e2e/.artifacts/G239-manage-token.png" });
    await expect(current).toHaveText("31");

    const byHand = page.getByRole("textbox", { name: "Set the current token by hand" });
    const onTv = async () => (await read(display)).manualToken;
    await byHand.fill("45");
    await byHand.press("Enter");
    await expect(current).toHaveText("45");
    expect(await onTv()).toBe(45);
    await page.getByRole("button", { name: `With doctor: ${b.name}` }).click();
    await expect(current).toHaveText("31, 3");
    expect(await onTv()).toBeNull();
    await byHand.fill("46");
    await byHand.press("Enter");
    await expect(current).toHaveText("46");
    await page.getByRole("button", { name: "Clear token for the screen" }).click();
    await expect(current).toHaveText("31, 3");
    const setCurrent = (api) =>
      api.patch("/api/queue-screen/current-token", { data: { token: 5 } });
    expect((await setCurrent(display)).status()).toBe(403);

    const rxMo = await one(
      `INSERT INTO doctors (name, short_name, role, is_active) VALUES ($1, $1, 'rx_mo', true)
       RETURNING id, name`,
      [`Dr G239 Pick ${tag}`],
    );
    staff.push(rxMo.id);
    await page.reload();
    const mo = page.getByRole("button", { name: `Assigned MO for ${a.name}` });
    const pickMo = async (name) => {
      await mo.click();
      await page.getByRole("option", { name }).click();
    };
    await pickMo(rxMo.name);
    await expect(mo).toHaveText(rxMo.name);
    await expect
      .poll(
        async () => mine((await read(display)).withDoctor).find((r) => r.visitId === a.id).moName,
      )
      .toBe(rxMo.name);
    await page.screenshot({ path: "e2e/.artifacts/G239-manage-mo.png" });
    await mo.click();
    await page.screenshot({ path: "e2e/.artifacts/G239-manage-mo-open.png" });
    await page.getByRole("option", { name: "Not assigned" }).click();
    await expect
      .poll(
        async () => mine((await read(display)).withDoctor).find((r) => r.visitId === a.id).moName,
      )
      .toBeNull();
  });

  test("the TV renews an expired login and goes live again", async ({ page }) => {
    const a = await seed("Anu", { token: 1 });
    await loginAs(page, "queue_display");
    await gotoReady(page, "/queue-screen", () => page.getByRole("rowheader", { name: a.name }));
    await page.context().setOffline(true);
    await page.evaluate(() => localStorage.setItem("gini_auth_token", "expired"));
    await expect(page.getByText("Reconnecting…").or(page.getByText("Not updated"))).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole("rowheader", { name: a.name })).toBeVisible();
    const renewed = page.waitForResponse(
      (r) => r.url().includes("/api/auth/refresh") && r.status() === 200,
      { timeout: 30_000 },
    );
    await page.context().setOffline(false);
    await renewed;
    await stage(a.id, "with_doctor");
    await expect(column(page, "Now with doctor")).toContainText(a.name, { timeout: 15_000 });
  });

  test("fifty patients fit at once and the screen settings are adjusted by mouse", async ({
    page,
  }) => {
    const long = "Maharani Gayatri Devi Chattopadhyay Venkataraman Subramaniam Iyer";
    const rows = [];
    for (let i = 0; i < 52; i += 1)
      rows.push(
        await seed(`L${i}`, {
          token: i < 48 ? i + 1 : null,
          minutes: i,
          mo: CONSULTANTS.beant.id,
          ...(i % 7 === 3 ? { name: `${long} ${tag}${i}` } : {}),
        }),
      );
    await stage(rows[0].id, "with_doctor");
    await stage(rows[3].id, "done");
    await page.setViewportSize({ width: 1920, height: 1080 });
    await loginAs(page, "queue_display");
    const list = column(page, "Waiting patients");
    await gotoReady(page, "/queue-screen", () => list.getByRole("rowheader").first());
    const expectFits = async () => {
      const fit = await list.evaluate((el) => {
        const area = el.querySelector(".qs-waiting__area").getBoundingClientRect();
        const cells = [...el.querySelectorAll("tbody tr")].map((r) => r.getBoundingClientRect());
        return {
          spill: Math.max(...cells.map((c) => c.bottom)) - area.bottom,
          font: parseFloat(getComputedStyle(el.querySelector("tbody th")).fontSize),
        };
      });
      expect(fit.spill).toBeLessThanOrEqual(1);
      return fit.font;
    };
    await expect(list.getByRole("rowheader")).toHaveCount(50);
    await expect(list.getByText(/page/)).toHaveCount(0);
    const smallText = await expectFits();
    expect(smallText).toBeGreaterThanOrEqual(16);
    await page.screenshot({ path: "e2e/.artifacts/G239-tv-50.png" });

    await page.getByRole("button", { name: "Screen settings" }).click();
    const slider = page.getByRole("slider", { name: "Patients at a time" });
    const box = await slider.boundingBox();
    await page.mouse.move(box.x + box.width * 0.82, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.11, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    await page.getByRole("slider", { name: "Change page every" }).fill("5");
    await page.screenshot({ path: "e2e/.artifacts/G239-tv-settings.png" });
    await expect(list.getByRole("rowheader")).toHaveCount(10);
    expect(await expectFits()).toBeGreaterThan(smallText);
    await page.keyboard.press("Escape");
    await expect(slider).toHaveCount(0);

    await page.reload();
    await expect(list.getByText(/page 1 of 5/)).toBeVisible();
    const first = await list.getByRole("rowheader").allTextContents();
    await expect(list.getByText(/page 2 of 5/)).toBeVisible({ timeout: 8000 });
    const second = await list.getByRole("rowheader").allTextContents();
    expect(second.some((name) => first.includes(name))).toBe(false);

    await page.getByRole("button", { name: "Screen settings" }).click();
    await page.getByRole("button", { name: "Reset" }).click();
    await page.getByRole("radio", { name: "3" }).check();
    await expect(list.getByRole("table")).toHaveCount(3);
    expect(await expectFits()).toBeGreaterThanOrEqual(16);
    await page.screenshot({ path: "e2e/.artifacts/G239-tv-3col-settings.png" });
    await page.getByRole("slider", { name: "Patients at a time" }).fill("10");
    await expect(list.getByRole("rowheader")).toHaveCount(10);
    await expectFits();
    await page.getByRole("button", { name: "Fewer patients" }).click();
    await expect(list.getByRole("rowheader")).toHaveCount(5);
    await page.getByRole("button", { name: "More patients" }).click();
    await page.getByRole("button", { name: "Close settings" }).click();
    await page.screenshot({ path: "e2e/.artifacts/G239-tv-3col-few.png" });
    await page.getByRole("button", { name: "Screen settings" }).click();
    await page.getByRole("radio", { name: "2" }).check();
    await expect(list.getByRole("table")).toHaveCount(2);
    await expectFits();
    await page.screenshot({ path: "e2e/.artifacts/G239-tv-2col-few.png" });
    await page.getByRole("radio", { name: "Auto", exact: true }).check();
    await expect(list.getByRole("table")).toHaveCount(1);
    for (const size of [
      { width: 1366, height: 768 },
      { width: 3840, height: 2160 },
    ]) {
      await page.setViewportSize(size);
      for (const count of ["5", "15", "50"]) {
        await page.getByRole("slider", { name: "Patients at a time" }).fill(count);
        await expect(list.getByRole("rowheader")).toHaveCount(Number(count));
        await expectFits();
      }
      await page.screenshot({ path: `e2e/.artifacts/G239-tv-${size.width}.png` });
    }
    await page.setViewportSize({ width: 1920, height: 1080 });
    const panel = page.getByRole("region", { name: "Screen settings" });
    await panel.getByRole("button", { name: "Reset" }).click();
    await page.getByRole("slider", { name: "Patients at a time" }).fill("20");
    await page.getByRole("slider", { name: "Change page every" }).fill("5");
    await panel.getByRole("radio", { name: "By hand" }).check();
    await expect(page.getByRole("slider", { name: "Change page every" })).toHaveCount(0);
    await page.screenshot({ path: "e2e/.artifacts/G239-tv-full-settings.png" });
    const shownPage = (n) => list.getByText(new RegExp(`page ${n} of 3`));
    await page.reload();
    await expect(shownPage(1)).toBeVisible();
    await page.waitForTimeout(6000);
    await expect(shownPage(1)).toBeVisible();
    await list.getByRole("button", { name: "Next page" }).click();
    await expect(shownPage(2)).toBeVisible();
    await list.getByRole("button", { name: "Previous page" }).click();
    await list.getByRole("button", { name: "Previous page" }).click();
    await expect(shownPage(3)).toBeVisible();

    await page.getByRole("button", { name: "Screen settings" }).click();
    for (const name of ["File no", "Gender", "Current token"])
      await panel.getByRole("checkbox", { name }).uncheck();
    await expect(list.getByRole("columnheader", { name: "File no" })).toHaveCount(0);
    await expect(list.getByRole("columnheader", { name: "Gender" })).toHaveCount(0);
    await expect(panel.getByRole("checkbox")).toHaveCount(4);
    await expect(page.getByLabel("Current token number")).toHaveCount(0);
    await expect(column(page, "Now with doctor")).not.toContainText(/Female|Male/);
    await panel.getByRole("button", { name: "Close settings" }).click();
    await expectFits();
    await page.screenshot({ path: "e2e/.artifacts/G239-tv-parts-hidden.png" });
  });
});

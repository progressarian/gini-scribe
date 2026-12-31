import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { USERS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const mo = await import("../../server/services/giniflow/moStation.js");
const lab = await import("../../server/services/giniflow/labStation.js");

const db = getPool();
const tag = newTag();
let ids;

const checkIn = (visit) =>
  query(
    `INSERT INTO giniflow_visit_events (visit_id, status, actor_role)
     VALUES ($1, 'checked_in', 'system')`,
    [visit],
  );

async function orderFor(label, urgency, { paid = true, daysAgo = 0 } = {}) {
  const { visit } = await extraVisit(ids, label);
  await checkIn(visit);
  await mo.orderTests(visit, { urgency, tests: [ids.hba1cName], actorId: USERS.admin.id }, db);
  const { id } = await one(`SELECT id FROM giniflow_lab_orders WHERE visit_id = $1`, [visit]);
  if (paid)
    await query(
      `UPDATE giniflow_lab_orders
          SET payment_status = 'paid', sample_status = 'paid', amount_paid = amount_total
        WHERE id = $1`,
      [id],
    );
  await query(
    `UPDATE giniflow_visits
        SET current_status = 'exited', results_status = 'ready', visit_date = visit_date - $2::int
      WHERE id = $1`,
    [visit, daysAgo],
  );
  return { id, visit, name: `P4 ${label} ${tag}` };
}

const queue = (room = "collection") => lab.getLabQueue(ids.day, null, db, { room });
const pendingIn = async (order) => (await queue()).pending.find((row) => row.orderId === order.id);
const advance = (order, to) =>
  lab.advanceSample(order.id, { to, actorId: USERS.lab.id, room: "collection" }, db);
const orderRow = (order) =>
  one(`SELECT urgency, sample_status FROM giniflow_lab_orders WHERE id = $1`, [order.id]);

test.describe.serial("G234 paid tests with no sample stay pending in the lab", () => {
  let later;
  let unpaid;
  let earlier;
  let old;

  test.beforeAll(async () => {
    ids = await setUp(tag);
    later = await orderFor("Later", "next_visit");
    unpaid = await orderFor("Unpaid", "next_visit", { paid: false });
    earlier = await orderFor("Earlier", "today", { daysAgo: 3 });
    old = await orderFor("Old", "today", { daysAgo: 31 });
  });

  test.afterAll(async () => tearDown(ids));

  test("1. a paid next-visit test is pending after the patient exits", async () => {
    const row = await pendingIn(later);
    expect(row).toMatchObject({ paid: true, leftFloor: true, urgency: "next_visit" });
    expect(row.nextAction.to).toBe("drawing");
  });

  test("2. an unpaid next-visit test stays out of the lab", async () => {
    expect(await pendingIn(unpaid)).toBeUndefined();
  });

  test("3. a paid test from an earlier day stays for 30 days", async () => {
    expect((await pendingIn(earlier)).fromDate).toBeTruthy();
    expect(await pendingIn(old)).toBeUndefined();
  });

  test("4. the processing room sees them without an action", async () => {
    const { uncollected } = await queue("processing");
    const row = uncollected.find((r) => r.orderId === later.id);
    expect(row).toBeTruthy();
    expect(row.nextAction).toBeNull();
  });

  test("5. both rooms show the patient on screen", async ({ page }) => {
    await loginAs(page, "lab_admin");
    for (const [room, title] of [
      ["collection", /Paid, patient left — sample not marked collected/],
      ["processing", /Paid — sample not marked collected/],
    ]) {
      const group = page.getByRole("region", { name: title });
      await gotoReady(page, `/giniflow/station/lab/${room}`, () => group);
      const card = group.getByRole("listitem").filter({ hasText: later.name });
      await expect(card).toContainText("Ordered for next visit");
      await expect(card.getByRole("button", { name: "Start collection" })).toHaveCount(
        room === "collection" ? 1 : 0,
      );
      await page.screenshot({ path: `e2e/.artifacts/G234-${room}.png`, fullPage: true });
    }
  });

  test("6. cancelling the start keeps it a next-visit test", async () => {
    await advance(later, "drawing");
    await lab.cancelDrawing(later.id, { actorId: USERS.lab.id, room: "collection" }, db);
    expect(await orderRow(later)).toEqual({ urgency: "next_visit", sample_status: "paid" });
    expect(await pendingIn(later)).toBeTruthy();
  });

  test("7. collecting the sample makes it a test of today and reaches processing", async () => {
    for (const order of [later, earlier]) {
      await advance(order, "drawing");
      await advance(order, "sample_sent");
      expect(await orderRow(order)).toEqual({ urgency: "today", sample_status: "sample_sent" });
      const bench = await queue("processing");
      expect(bench.sent.some((row) => row.orderId === order.id)).toBe(true);
      expect(bench.uncollected.some((row) => row.orderId === order.id)).toBe(false);
    }
    const visit = await one(`SELECT results_status FROM giniflow_visits WHERE id = $1`, [
      later.visit,
    ]);
    expect(visit.results_status).toBe("partial");
  });
});

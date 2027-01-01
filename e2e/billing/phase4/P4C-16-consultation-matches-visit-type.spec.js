import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../../helpers/db.mjs";
import { apiAs, loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { USERS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { autoConsultation, extraVisit, newTag, setUp, tearDown } from "./p4-bills-fixture.mjs";
import { openAddItems } from "../../helpers/addItems.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const requests = await import("../../../server/services/billing/billingRequests.js");

const db = getPool();
const tag = newTag();
const RECEPTION = "/giniflow/station/reception";
const desk = { actorId: USERS.reception.id, ip: "10.9.16.1", role: "reception" };
const admin = { actorId: USERS.reception_admin.id, ip: "10.9.16.2" };
const visits = {};
let ids;
let autoBefore;

async function search(visitId, q = tag) {
  const api = await apiAs("reception");
  const response = await api.get("/api/billing/items/search", {
    params: { q, limit: 20, ...(visitId ? { visit_id: visitId } : {}) },
  });
  const body = await response.json();
  await api.dispose();
  expect(response.status(), JSON.stringify(body)).toBe(200);
  return body;
}

async function openDraft(visitId) {
  const api = await apiAs("reception");
  const response = await api.post(`/api/billing/visits/${visitId}/bills`, { data: {} });
  const body = await response.json();
  await api.dispose();
  expect(response.status(), JSON.stringify(body)).toBe(200);
  return body;
}

async function addLine(billId, data) {
  const api = await apiAs("reception");
  const response = await api.post(`/api/billing/bills/${billId}/lines`, { data });
  const body = await response.json();
  await api.dispose();
  return { status: response.status(), body };
}

const consultationIds = (body) =>
  body.items
    .filter((item) => item.kind === "consultation")
    .map((item) => item.id)
    .sort((a, b) => a - b);
const otherIds = (body) =>
  body.items
    .filter((item) => item.kind !== "consultation")
    .map((item) => item.id)
    .sort((a, b) => a - b);
const sorted = (...values) => [...values].sort((a, b) => a - b);

const liveItems = (visitId) =>
  query(`SELECT service_item_id FROM bill_lines WHERE visit_id = $1 AND is_live ORDER BY line_no`, [
    visitId,
  ]).then((r) => r.rows.map((row) => row.service_item_id));

const addItems = (page) => page.getByRole("region", { name: "Add items" });
const results = (page) => addItems(page).getByRole("list", { name: "Item search results" });
const searchInput = (page) => addItems(page).getByRole("searchbox", { name: "Search items" });

test.describe
  .serial("P4C-16 any consultation can be searched and added whatever the visit type", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    autoBefore = await autoConsultation(false);
    visits.fu = await extraVisit(ids, "C16Fu", { visitType: "Follow Up" });
    visits.none = await extraVisit(ids, "C16None", { visitType: null });
    visits.invest = await extraVisit(ids, "C16Invest", { visitType: "Investigation" });
    visits.again = await extraVisit(ids, "C16Again", { visitType: "Follow Up" });
  });

  test.afterAll(async () => {
    try {
      if (autoBefore !== undefined) await autoConsultation(autoBefore);
    } finally {
      await tearDown(ids);
    }
  });

  test("1. search shows every consultation whatever the visit type", async () => {
    const all = sorted(ids.consultNew, ids.consultFu, ids.consultDoctorNew);
    for (const visitId of [ids.visit, visits.fu.visit, visits.none.visit, visits.invest.visit]) {
      expect(consultationIds(await search(visitId))).toEqual(all);
    }
  });

  test("2. other items are the same whatever the visit type", async () => {
    const expected = sorted(ids.dressing, ids.brace, ids.hba1c, ids.abi);
    for (const visitId of [ids.visit, visits.fu.visit, visits.none.visit, null]) {
      expect(otherIds(await search(visitId))).toEqual(expected);
    }
    const fu = await search(visits.fu.visit, `Dressing ${tag}`);
    expect(fu.items.map((item) => item.id)).toEqual([ids.dressing]);
  });

  test("3. the server takes either consultation type on any visit", async () => {
    for (const [visitId, itemId] of [
      [ids.visit, ids.consultFu],
      [visits.fu.visit, ids.consultDoctorNew],
      [visits.none.visit, ids.consultFu],
    ]) {
      const draft = await openDraft(visitId);
      const added = await addLine(draft.id, { item_id: itemId });
      expect(added.status, JSON.stringify(added.body)).toBe(200);
      expect(await liveItems(visitId)).toEqual([itemId]);
    }
  });

  test("4. an approved bill-again of the other type is added and uses the approval", async () => {
    const draft = await openDraft(visits.again.visit);
    const first = await addLine(draft.id, { item_id: ids.consultFu });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    await query(`UPDATE appointments SET visit_type = 'New Patient' WHERE id = $1`, [
      visits.again.appointment,
    ]);
    const asked = await requests.createRepeatRequest(
      { service_item_id: ids.consultFu, visit_id: visits.again.visit, reason: "Seen twice" },
      desk,
      db,
    );
    await requests.approveRequest(asked.id, { note: "ok" }, admin, db);
    const again = await addLine(draft.id, {
      item_id: ids.consultFu,
      repeat_request_id: asked.id,
    });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    const request = await one(`SELECT status FROM billing_requests WHERE id = $1`, [asked.id]);
    expect(request.status).not.toBe("approved");
    expect(await liveItems(visits.again.visit)).toEqual([ids.consultFu, ids.consultFu]);
  });

  test("5. the counter lists both consultation types on a Follow Up visit", async ({ page }) => {
    await loginAs(page, "reception");
    await gotoReady(page, `${RECEPTION}?tab=bill&visit=${visits.fu.visit}`, () => addItems(page));
    await openAddItems(page);
    await searchInput(page).fill(tag);
    await expect(results(page)).toContainText(`Consultation Follow Up ${tag}`);
    await expect(results(page)).toContainText(`Consultation New ${tag}`);
    await expect(results(page)).toContainText(`Dressing ${tag}`);
  });
});

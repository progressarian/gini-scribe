import { test, expect } from "@playwright/test";
import { query } from "../../helpers/db.mjs";
import { apiAs, loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import {
  autoConsultation,
  desk,
  extraVisit,
  failure,
  newTag,
  setUp,
  tearDown,
} from "../phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");

const tag = newTag();
const RECEPTION = "/giniflow/station/reception";
let ids;
let autoBefore;

async function openDraft(visitId) {
  const api = await apiAs("reception");
  const response = await api.post(`/api/billing/visits/${visitId}/bills`, { data: {} });
  const body = await response.json();
  await api.dispose();
  expect(response.status(), JSON.stringify(body)).toBe(200);
  return body;
}

const lineOf = (billId, itemId) =>
  query(
    `SELECT id, patient_payable::numeric AS payable, manual_discount_kind, manual_discount_value,
            manual_discount_reason, manual_discount_by
       FROM bill_lines WHERE bill_id = $1 AND service_item_id = $2 AND is_live`,
    [billId, itemId],
  ).then((r) => r.rows[0]);

test.describe.serial("Free consultation at the billing counter", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    autoBefore = await autoConsultation(false);
  });

  test.afterAll(async () => {
    if (autoBefore !== undefined) await autoConsultation(autoBefore);
    await tearDown(ids);
  });

  test("a consultation added free is ₹0 and keeps its reason", async () => {
    const made = await extraVisit(ids, `free-svc-${tag}`, { visitType: "Follow Up" });
    const draft = await openDraft(made.visit);
    await bills.addLine(
      draft.id,
      { item_id: ids.consultFu, free_reason: "Follow-up within 3 days" },
      desk,
    );
    const line = await lineOf(draft.id, ids.consultFu);
    expect(Number(line.payable)).toBe(0);
    expect(line.manual_discount_kind).toBe("percent");
    expect(Number(line.manual_discount_value)).toBe(100);
    expect(line.manual_discount_reason).toBe("Follow-up within 3 days");
    expect(line.manual_discount_by).toBe(desk.actorId);
    const { rows: audit } = await query(
      `SELECT after FROM billing_audit WHERE entity = 'bill_lines' AND entity_id = $1
          AND action = 'create'`,
      [line.id],
    );
    expect(audit[0].after.manual_discount_reason).toBe("Follow-up within 3 days");
  });

  test("only a consultation can be added free", async () => {
    const made = await extraVisit(ids, `free-item-${tag}`, { visitType: "Follow Up" });
    const draft = await openDraft(made.visit);
    const error = await failure(
      bills.addLine(draft.id, { item_id: ids.dressing, free_reason: "Staff" }, desk),
    );
    expect(error?.status).toBe(400);
    expect(error.message).toBe("Only a consultation can be added free");
    expect(await lineOf(draft.id, ids.dressing)).toBeUndefined();
  });

  test("the desk API takes a free reason and refuses a blank one", async () => {
    const made = await extraVisit(ids, `free-api-${tag}`, { visitType: "Follow Up" });
    const draft = await openDraft(made.visit);
    const api = await apiAs("reception");
    const blank = await api.post(`/api/billing/bills/${draft.id}/lines`, {
      data: { item_id: ids.consultFu, free_reason: "  " },
    });
    expect(blank.status()).toBe(400);
    const ok = await api.post(`/api/billing/bills/${draft.id}/lines`, {
      data: { item_id: ids.consultFu, free_reason: "Doctor's relative" },
    });
    expect(ok.status(), await ok.text()).toBe(200);
    await api.dispose();
    const line = await lineOf(draft.id, ids.consultFu);
    expect(Number(line.payable)).toBe(0);
    expect(line.manual_discount_reason).toBe("Doctor's relative");
  });

  test("reception picks Free on the consultation card and gives a reason", async ({ page }) => {
    const made = await extraVisit(ids, `free-ui-${tag}`, { visitType: "Follow Up" });
    await openDraft(made.visit);
    await loginAs(page, "reception");
    await gotoReady(page, `${RECEPTION}?tab=bill&visit=${made.visit}`, () =>
      page.getByRole("region", { name: "Add items" }),
    );
    const card = page.getByRole("region", { name: "Consultation", exact: true });
    await card.getByRole("button", { name: "Free", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Add this consultation free?")).toBeVisible();
    await dialog.getByRole("radio", { name: "Other reason" }).check();
    const confirm = dialog.getByRole("button", { name: "Add free" });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole("textbox", { name: "Describe the reason" }).fill("Camp patient");
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    const table = page.getByRole("table", { name: "Bill lines" });
    await expect(table.getByText(/100% off.*Camp patient/)).toBeVisible();
  });
});

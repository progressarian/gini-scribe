import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../../helpers/db.mjs";
import { apiAs, loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { openAddItems } from "../../helpers/addItems.mjs";
import { CONSULTANTS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { newTag, setUp, tearDown } from "./p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { searchDeskItems } = await import("../../../server/services/billing/serviceItems.js");

const db = getPool();
const tag = newTag();
const made = {};
let ids;

async function add(key, name, extra = {}) {
  made[key] = (
    await one(
      `INSERT INTO service_items (code, name, subgroup_id, base_price, kind, visit_type,
                                  follow_up_within_days, doctor_id)
       VALUES ($1, $2, $3, 100, $4, $5, $6, $7) RETURNING id`,
      [
        `P4-${key}-${tag}`,
        name,
        ids.subgroup,
        extra.kind ?? "consultation",
        extra.visitType ?? null,
        extra.days ?? null,
        extra.doctorId ?? null,
      ],
    )
  ).id;
}

const search = async (q, more = {}) =>
  (await searchDeskItems({ q: `${q} ${tag}`, ...more }, db)).items.map((item) => item.id);

test.describe.serial("P4C-73 item search finds what the desk means", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await add("OWN", `Follow-up within 3 Day ${tag}`, {
      visitType: "Follow Up",
      days: 3,
      doctorId: CONSULTANTS.banshali.id,
    });
    await add("OTHER", `A Follow-up within 3 Day ${tag}`, {
      visitType: "Follow Up",
      days: 3,
      doctorId: CONSULTANTS.rahul.id,
    });
    await add("THIRTY", `A Dressing pack 30 days ${tag}`, { kind: "procedure" });
    await add("SHORT", `Short review ${tag}`, {
      visitType: "Follow Up",
      days: 4,
      doctorId: CONSULTANTS.rahul.id,
    });
    await add("ALIAS", `Lipid panel ${tag}`, { kind: "procedure" });
    await query(
      `INSERT INTO service_item_aliases (service_item_id, name, flat_name) VALUES ($1, $2, $3)`,
      [made.ALIAS, `Cholesterol ${tag}`, `cholesterol${tag}`.toLowerCase().replace(/\W|_/g, "")],
    );
  });

  test.afterAll(async () => {
    await query(`DELETE FROM service_items WHERE id = ANY($1)`, [Object.values(made)]);
    await tearDown(ids);
  });

  for (const typed of [
    "3 days",
    "3 day",
    "3days",
    "3-days",
    "follow up in 3 days",
    "followup 3 days",
    "3 days follow-up",
  ]) {
    test(`"${typed}" finds the 3-day follow-up`, async () => {
      const found = await search(typed);
      expect(found.sort()).toEqual([made.OWN, made.OTHER].sort());
    });
  }

  test("the bill's doctor comes first, and 3 days never brings 4 or 30 days", async () => {
    const found = await search("3 days", { doctorId: CONSULTANTS.banshali.id });
    expect(found).toEqual([made.OWN, made.OTHER]);
    const other = await search("3 days", { doctorId: CONSULTANTS.rahul.id });
    expect(other[0]).toBe(made.OTHER);
  });

  test("the day limit and other names of an item are searched too", async () => {
    expect(await search("4 days")).toEqual([made.SHORT]);
    expect(await search("30 days")).toEqual([made.THIRTY]);
    expect(await search("cholesterol")).toEqual([made.ALIAS]);
  });

  test("symbols are matched as typed, never as wildcards", async () => {
    expect((await searchDeskItems({ q: "%%" }, db)).items).toEqual([]);
  });

  test("the endpoint refuses a bad doctor", async () => {
    const api = await apiAs("reception");
    const response = await api.get("/api/billing/items/search?q=cbc&doctor_id=abc");
    await api.dispose();
    expect(response.status()).toBe(400);
  });

  test("typing 3 days at the counter lists the bill's doctor first", async ({ page }) => {
    const asked = [];
    page.on("request", (request) => {
      if (request.url().includes("/items/search")) asked.push(new URL(request.url()).searchParams);
    });
    await loginAs(page, "reception");
    const region = page.getByRole("region", { name: "Add items" });
    await gotoReady(page, `/giniflow/station/reception?tab=bill&visit=${ids.visit}`, () => region);
    await openAddItems(page);
    await region.getByRole("searchbox", { name: "Search items" }).fill(`3 days ${tag}`);
    await expect(region.getByRole("listitem").first()).toContainText(
      `Follow-up within 3 Day ${tag}`,
    );
    expect(asked.at(-1).get("doctor_id")).toBe(String(CONSULTANTS.banshali.id));
  });
});

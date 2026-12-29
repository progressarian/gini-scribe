import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import { DEFAULT_RX_SECTION_ORDER, normalizeRxSectionOrder } from "../../shared/rxSections.js";
import { buildPrescriptionHtml } from "../../server/templates/prescriptionTemplate.js";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
const NOTE = "Bring insulin pen\nCheck feet <every> visit";
let ids;
let made;
let other;
let later;

const path = (station, visit) => `/api/giniflow/stations/${station}/${visit}/rx-text/followUp`;

const patientOf = async (visit) =>
  (await query(`SELECT patient_id FROM giniflow_visits WHERE id = $1`, [visit])).rows[0].patient_id;

const readNote = async (visit) => {
  const { rows } = await query(
    `SELECT n.note FROM patient_follow_up_notes n
       JOIN giniflow_visits v ON v.patient_id = n.patient_id WHERE v.id = $1`,
    [visit],
  );
  return rows[0]?.note ?? null;
};

const expectHighlighted = async (page) => {
  const colour = (id) =>
    page.locator(id).evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(await colour("#s-rx-followUp")).not.toBe(await colour("#s-rx-referral"));
};

test.describe.serial("G230 patient follow-up note", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "FollowNote", { healthray: false });
    other = await extraVisit(ids, "FollowOther", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'vitals_done' WHERE id = $1`, [
      made.visit,
    ]);
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
       VALUES ($1, 'checked_in', 'reception', NOW() - interval '20 minutes'),
              ($1, 'vitals_done', 'vitals', NOW() - interval '5 minutes')`,
      [made.visit],
    );
    const { rows } = await query(
      `INSERT INTO giniflow_visits (patient_id, visit_date, current_status)
       SELECT patient_id, visit_date - 30, 'vitals_done' FROM giniflow_visits WHERE id = $1
       RETURNING id`,
      [made.visit],
    );
    later = rows[0].id;
  });

  test.afterAll(async () => {
    const visits = [made?.visit, other?.visit, later].filter(Boolean);
    await query(
      `DELETE FROM patient_follow_up_notes WHERE patient_id IN
         (SELECT patient_id FROM giniflow_visits WHERE id = ANY($1))`,
      [visits],
    );
    await query(`DELETE FROM giniflow_care_plans WHERE visit_id = ANY($1)`, [visits]);
    if (later) await query(`DELETE FROM giniflow_visits WHERE id = $1`, [later]);
    await tearDown(ids);
  });

  test("1. the MO writes it in a highlighted section above Referral and it survives a reload", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    const open = async () => {
      await gotoReady(page, "/giniflow/station/mo", () =>
        page.getByText(`P4 FollowNote ${tag}`).first(),
      );
      await page.getByText(`P4 FollowNote ${tag}`).first().click();
    };
    await open();

    const section = page.locator("#s-rx-followUp");
    await expect(section).toBeVisible();
    await expectHighlighted(page);
    const top = (await section.boundingBox()).y;
    expect(top).toBeGreaterThan((await page.locator("#s-rx-notes").boundingBox()).y);
    expect(top).toBeLessThan((await page.locator("#s-rx-referral").boundingBox()).y);

    await section.getByLabel("Follow-up note for this patient").fill(NOTE);
    await expect.poll(() => readNote(made.visit)).toBe(NOTE);
    await expect(section.getByText(/Last updated/)).toBeVisible();
    await section.screenshot({ path: "e2e/.artifacts/G230-follow-up-note.png" });

    await open();
    await expect(section.getByLabel("Follow-up note for this patient")).toHaveValue(NOTE);
  });

  test("2. every visit of the patient reads it, another patient does not", async () => {
    const api = await apiAs("admin");
    for (const station of ["doctor", "mo"]) {
      expect((await (await api.get(path(station, later))).json()).text).toBe(NOTE);
      expect((await (await api.get(path(station, other.visit))).json()).text).toBe("");
    }
    await api.dispose();
  });

  test("3. the doctor page shows it above Referral and links to it", async ({ page }) => {
    await loginAs(page, "admin");
    const section = page.locator("#s-rx-followUp");
    await gotoReady(page, `/giniflow/station/doctor/${made.visit}`, () => section);
    await expect(section.getByLabel("Follow-up note for this patient")).toHaveValue(NOTE);
    await expectHighlighted(page);
    expect((await section.boundingBox()).y).toBeLessThan(
      (await page.locator("#s-rx-referral").boundingBox()).y,
    );
    await expect(page.getByRole("button", { name: "Follow-up note" }).first()).toBeVisible();
  });

  test("4. the prescription payload carries it and the print shows it", async () => {
    const { buildVisitPayloadFromDb } =
      await import("../../server/services/prescriptionAutoSave.js");
    const payload = await buildVisitPayloadFromDb(await patientOf(made.visit), {
      visitId: made.visit,
    });
    expect(payload.followUpNote).toBe(NOTE);
    const html = buildPrescriptionHtml({ ...payload, referralNote: "Cardiology" });
    expect(html).toContain("Check feet &lt;every&gt; visit");
    expect(html.indexOf(">Follow-up note<")).toBeGreaterThan(0);
    expect(html.indexOf(">Follow-up note<")).toBeLessThan(html.indexOf(">Referral<"));
    expect(buildPrescriptionHtml({ ...payload, followUpNote: null })).not.toContain(
      ">Follow-up note<",
    );
  });

  test("5. editing marks today's plan as changed, clearing empties it, limits hold", async () => {
    const api = await apiAs("admin");
    const touched = async () =>
      (
        await query(
          `SELECT max(updated_at)::text AS at FROM giniflow_care_plans WHERE visit_id = $1`,
          [made.visit],
        )
      ).rows[0].at;
    const before = await touched();
    expect((await api.put(path("doctor", made.visit), { data: { text: "Edited" } })).ok()).toBe(
      true,
    );
    expect(await readNote(later)).toBe("Edited");
    expect(await touched()).not.toBe(before);

    expect((await api.put(path("mo", made.visit), { data: { text: "  " } })).ok()).toBe(true);
    expect(await readNote(made.visit)).toBeNull();
    const long = await api.put(path("mo", made.visit), { data: { text: "x".repeat(4001) } });
    expect(long.status()).toBe(400);
    await api.dispose();

    const reception = await apiAs("reception");
    expect((await reception.get(path("mo", made.visit))).status()).toBe(403);
    await reception.dispose();
  });

  test("6. a saved print order without the section gains it right before Referral", () => {
    const saved = [
      "medicines",
      ...DEFAULT_RX_SECTION_ORDER.filter((id) => !["medicines", "followUp"].includes(id)),
    ];
    const order = normalizeRxSectionOrder(saved);
    expect(order[0]).toBe("medicines");
    expect(order.indexOf("followUp")).toBe(order.indexOf("referral") - 1);
    expect(order).toHaveLength(DEFAULT_RX_SECTION_ORDER.length);
    expect(normalizeRxSectionOrder([])).toEqual(DEFAULT_RX_SECTION_ORDER);
  });
});

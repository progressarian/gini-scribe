import { test, expect } from "@playwright/test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { query, one } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { closePdfViewer, pdfViewer } from "../helpers/pdfViewer.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";

const doctor = CONSULTANTS.banshali;
const patients = [];
const OLD_DAY = "2026-01-12";
const NEW_DAY = "2026-03-16";
const OLD_MED = "Oldvisit Glimep 2";
const CURRENT_MED = "Currentvisit Sitaglip 100";

const longNote = (label) =>
  [
    `${label}\nComplaints: thirst and tiredness for two weeks.`,
    `Advice: walk 30 minutes daily.\n${"Detailed history line. ".repeat(40)}`,
    `Plan: review sugars.`,
  ].join("\n\n---\n\n");

async function appointment(patient, values) {
  return one(
    `INSERT INTO appointments (patient_id, patient_name, appointment_date, doctor_name, visit_type,
                               status, healthray_id, healthray_clinical_notes,
                               healthray_medications, healthray_diagnoses, healthray_follow_up,
                               notes_read_status)
     VALUES ($1, $2, $3::date, $4, 'Follow Up', 'completed', $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10)
     RETURNING id`,
    [
      patient.id,
      patient.name,
      values.day,
      doctor.name,
      values.healthrayId ?? null,
      values.note ?? null,
      JSON.stringify(values.meds ?? []),
      JSON.stringify(values.dx ?? []),
      values.followUp ? JSON.stringify(values.followUp) : null,
      values.status ?? null,
    ],
  );
}

const holdPrintFrames = (page) =>
  page.addInitScript(() => {
    Object.defineProperty(HTMLIFrameElement.prototype, "src", {
      configurable: true,
      get() {
        return this.getAttribute("src") || "";
      },
      set(value) {
        if (this.classList.contains("pdf-print-frame")) this.dataset.printSrc = value;
        else this.setAttribute("src", value);
      },
    });
  });

const expectSentToPrinter = async (page, click) => {
  const response = page.waitForResponse((r) => r.url().includes("/prescription.pdf"));
  await click();
  expect((await response).status()).toBe(200);
  await expect(page.locator("iframe.pdf-print-frame")).toHaveAttribute("data-print-src", /^blob:/);
};

async function pdfText(buffer) {
  const document = await getDocument({ data: new Uint8Array(buffer) }).promise;
  const pages = [];
  for (let at = 1; at <= document.numPages; at += 1) {
    const content = await (await document.getPage(at)).getTextContent();
    pages.push(content.items.map((item) => item.str).join(" "));
  }
  return pages.join(" ").replace(/\s+/g, " ");
}

async function buildNotesFixture() {
  const patient = await buildPatient();
  const other = await buildPatient();
  patients.push(patient.id, other.id);
  const old = await appointment(patient, {
    day: OLD_DAY,
    healthrayId: 900000000 + patient.id * 10 + 1,
    note: longNote("HealthRay visit note"),
    meds: [{ name: OLD_MED, dose: "2 mg", frequency: "OD", timing: "Before breakfast" }],
    dx: [
      { name: "TYPE 2 DM", status: "Present", details: "Since 2015, AOO 40 years" },
      { name: "NEUROPATHY+", status: "Present" },
      { name: "CAD-", status: "Absent" },
    ],
    followUp: { date: null, timing: "2 months", notes: null },
    status: "read",
  });
  const recent = await appointment(patient, {
    day: NEW_DAY,
    note: "Scribe case sheet\nComplaints: follow-up review.",
    status: "scribe",
  });
  await appointment(patient, {
    day: "2026-02-10",
    healthrayId: 900000000 + patient.id * 10 + 2,
    note: "",
  });
  const foreign = await appointment(other, { day: OLD_DAY, note: "Another patient's note" });
  await query(
    `INSERT INTO medications (patient_id, name, dose, frequency, is_active, started_date)
     VALUES ($1, $2, '100 mg', 'OD', true, $3::date)`,
    [patient.id, CURRENT_MED, NEW_DAY],
  );
  return { patient, old: old.id, recent: recent.id, foreign: foreign.id };
}

test.describe.serial("V07 visit notes tab — list and per-visit prescription print", () => {
  let fx;

  test.beforeAll(async () => {
    fx = await buildNotesFixture();
  });

  test.afterAll(async () => {
    await query(`DELETE FROM medications WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM appointments WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM patients WHERE id = ANY($1)`, [patients]);
  });

  test("1. the API lists only the patient's written notes, newest first, with their source", async () => {
    const api = await apiAs("banshali");
    const res = await api.get(`/api/visit-notes/${fx.patient.id}`);
    expect(res.status()).toBe(200);
    const { notes } = await res.json();
    expect(notes.map((n) => [n.id, n.visit_date, n.source])).toEqual([
      [fx.recent, NEW_DAY, "scribe"],
      [fx.old, OLD_DAY, "healthray"],
    ]);
    expect(notes[1].note).toContain("HealthRay visit note");
    await api.dispose();
  });

  test("2. printing an older visit uses that visit's medicines, not today's", async () => {
    const api = await apiAs("banshali");
    const res = await api.get(`/api/visit-notes/${fx.patient.id}/${fx.old}/prescription.pdf`);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/pdf");
    const text = await pdfText(await res.body());
    expect(text).toContain(fx.patient.name);
    expect(text).toContain(OLD_MED);
    expect(text).toMatch(
      /DIAGNOSIS Type 2 DM, Since 2015, AOO 40 years Neuropathy CLINICAL HISTORY/,
    );
    expect(text).not.toMatch(/PRESENT/);
    expect(text).not.toMatch(/\bCAD\b/);
    expect(text).not.toContain(CURRENT_MED);
    expect(text).toMatch(/12\s*Jan(uary)?\s*2026/i);
    await api.dispose();
  });

  test("3. printing the latest visit matches the current prescription", async () => {
    const api = await apiAs("banshali");
    const res = await api.get(`/api/visit-notes/${fx.patient.id}/${fx.recent}/prescription.pdf`);
    expect(res.status()).toBe(200);
    const text = await pdfText(await res.body());
    expect(text).toContain(CURRENT_MED);
    expect(text).not.toContain(OLD_MED);
    await api.dispose();
  });

  test("4. another patient's visit and roles without chart access are refused", async () => {
    const api = await apiAs("banshali");
    const foreign = await api.get(
      `/api/visit-notes/${fx.patient.id}/${fx.foreign}/prescription.pdf`,
    );
    expect(foreign.status()).toBe(404);
    expect((await foreign.json()).error).toBe("This visit was not found for the patient");
    const bad = await api.get(`/api/visit-notes/abc`);
    expect(bad.status()).toBe(400);
    await api.dispose();

    const obt = await apiAs("obt_one");
    expect((await obt.get(`/api/visit-notes/${fx.patient.id}`)).status()).toBe(403);
    await obt.dispose();

    const coordinator = await apiAs("coordinator");
    expect((await coordinator.get(`/api/visit-notes/${fx.patient.id}`)).status()).toBe(200);
    expect(
      (
        await coordinator.get(`/api/visit-notes/${fx.patient.id}/${fx.old}/prescription.pdf`)
      ).status(),
    ).toBe(200);
    await coordinator.dispose();
  });

  test("5. the Notes tab shows each note and prints its prescription", async ({ page }) => {
    await holdPrintFrames(page);
    await loginAs(page, "banshali");
    const tab = () => page.getByRole("button", { name: "Notes", exact: true });
    await gotoReady(page, `/visit?patient=${fx.patient.id}&tab=notes`, tab);
    await expect(tab()).toHaveClass(/\bon\b/);

    const notes = page.locator("article.vnote");
    await expect(notes).toHaveCount(2);
    await expect(notes.nth(0)).toContainText("Written in Scribe");
    await expect(notes.nth(0)).toContainText("Scribe case sheet");
    await expect(notes.nth(1)).toContainText(doctor.name);
    await expect(page.getByText("Imported from HealthRay")).toHaveCount(0);

    const older = notes.nth(1);
    const toggle = older.getByRole("button", { name: /^12\/Jan\/2026/ });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(older.getByText("HealthRay visit note")).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(older.getByText(/HealthRay visit note/)).toBeVisible();
    await expect(older).not.toContainText("Plan: review sugars.");
    await older.getByRole("button", { name: "Show full note" }).click();
    await expect(older).toContainText("Plan: review sugars.");
    await expect(older.getByRole("button", { name: "Show less" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    await older.getByRole("button", { name: /View prescription for the visit of/ }).click();
    await expect(pdfViewer(page).locator(".pdf-modal-name")).toContainText(
      `Prescription — ${fx.patient.name}`,
    );
    await expect(pdfViewer(page).locator("canvas.pdf-js-page").first()).toBeVisible({
      timeout: 30000,
    });
    await expect(pdfViewer(page).locator(".pdf-js-error")).toHaveCount(0);
    await closePdfViewer(page);

    await expectSentToPrinter(page, () =>
      older.getByRole("button", { name: /Print prescription for the visit of/ }).click(),
    );
    await expect(older.getByRole("button", { name: /Print prescription/ })).toBeEnabled();
  });

  test("6. five notes show first, older ones load five at a time", async ({ page }) => {
    const many = await buildPatient();
    patients.push(many.id);
    for (let i = 1; i <= 7; i += 1) {
      await appointment(many, {
        day: `2025-0${i}-10`,
        note: `Paged note number ${i}`,
        status: "read",
      });
    }
    await loginAs(page, "banshali");
    await gotoReady(page, `/visit?patient=${many.id}&tab=notes`, () =>
      page.locator("article.vnote").first(),
    );
    const notes = page.locator("article.vnote");
    await expect(notes).toHaveCount(5);
    await expect(notes.nth(0).getByText("Paged note number 7")).toBeVisible();
    await expect(notes.nth(1).getByText("Paged note number 6")).toBeHidden();
    await page.getByRole("button", { name: "Load 2 more notes (2 older)" }).click();
    await expect(notes).toHaveCount(7);
    await expect(page.getByRole("button", { name: /Load .* more/ })).toHaveCount(0);
  });

  test("7. a patient with no notes sees an explanation, not a blank tab", async ({ page }) => {
    const empty = await buildPatient();
    patients.push(empty.id);
    await loginAs(page, "banshali");
    await gotoReady(page, `/visit?patient=${empty.id}&tab=notes`, () =>
      page.getByText("No visit notes yet"),
    );
    await expect(page.locator("article.vnote")).toHaveCount(0);
  });
});

test.describe.serial("V07 visit notes on the Gini Flow MO and doctor stations", () => {
  const tag = newTag();
  const name = `P4 Notes ${tag}`;
  const NOTE_DAY = "2026-02-02";
  let ids;
  let made;
  const section = (page) => page.locator("#s-visit-notes");

  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "Notes", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'vitals_done' WHERE id = $1`, [
      made.visit,
    ]);
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
       VALUES ($1, 'checked_in', 'reception', NOW() - interval '20 minutes'),
              ($1, 'vitals_done', 'vitals', NOW() - interval '5 minutes')`,
      [made.visit],
    );
    await query(
      `INSERT INTO appointments (patient_id, patient_name, appointment_date, doctor_name,
                                 visit_type, status, healthray_clinical_notes, healthray_medications)
       VALUES ($1, $2, $3::date, $4, 'Follow Up', 'completed', $5, $6::jsonb)`,
      [
        made.patient,
        name,
        NOTE_DAY,
        doctor.name,
        "COMPLAINTS:\nStation note from February",
        JSON.stringify([{ name: OLD_MED, dose: "2 mg", frequency: "OD" }]),
      ],
    );
  });

  test.afterAll(async () => {
    await query(`DELETE FROM appointments WHERE patient_id = $1 AND appointment_date = $2`, [
      made?.patient,
      NOTE_DAY,
    ]);
    await tearDown(ids);
  });

  test("1. the MO station shows the patient's notes and prints a visit's prescription", async ({
    page,
  }) => {
    await holdPrintFrames(page);
    await loginAs(page, "admin");
    await gotoReady(page, "/giniflow/station/mo", () => page.getByText(name).first());
    await page.getByText(name).first().click();

    await expect(section(page)).toContainText("Station note from February");
    await expect(section(page)).not.toContainText("Imported from HealthRay");
    await expectSentToPrinter(page, () =>
      section(page)
        .getByRole("button", { name: /Print prescription for the visit of/ })
        .click(),
    );
  });

  test("2. the doctor's consult page lists the notes in its section nav and opens the Rx", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    await gotoReady(page, `/giniflow/station/doctor/${made.visit}`, () =>
      section(page).getByText("Station note from February"),
    );
    await expect(
      page
        .getByRole("navigation", { name: "Consult sections" })
        .getByRole("button", { name: "Visit notes" }),
    ).toBeVisible();
    await section(page)
      .getByRole("button", { name: /View prescription for the visit of/ })
      .click();
    await expect(pdfViewer(page).locator("canvas.pdf-js-page").first()).toBeVisible({
      timeout: 30000,
    });
    await closePdfViewer(page);
  });
});

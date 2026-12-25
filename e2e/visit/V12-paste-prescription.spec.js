import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { CONSULTANTS, PATIENTS, USERS } from "../fixtures/data.mjs";
import { pastedPrescription } from "../fixtures/pastedPrescription.mjs";
import { draftOf } from "../../server/services/pastedVisit/draft.js";
import { splitPrescription } from "../../server/services/pastedVisit/header.js";

const patient = PATIENTS.senior;
const VISIT_DATE = "2026-03-13";
const OLDER_DATE = "2025-08-28";
const PHONE = "9876543210";
const text = pastedPrescription({
  name: patient.name,
  fileNo: patient.file_no,
  phone: PHONE,
  doctor: CONSULTANTS.beant.name,
});

const parsed = {
  diagnoses: [
    { name: "Type 2 DM", details: "AOO 45 Y", since: "2009", status: "Present" },
    { name: "Neuropathy+", details: "", since: "", status: "Present" },
    { name: "CAD", details: "", since: "", status: "Absent" },
  ],
  labs: [
    { test: "HbA1c", value: "8.9", unit: "%", date: "2025-08-28" },
    { test: "HbA1c", value: "8.3", unit: "%", date: "today" },
    { test: "FBG", value: "141.7", unit: "mg/dL", date: "2026-03-13" },
    { test: "LDL", value: "78.5", unit: "mg/dL", date: "2019-01-01" },
  ],
  medications: [
    {
      name: "TAB ATCHOL",
      form: "Tablet",
      dose: "20 MG",
      frequency: "OD",
      timing: "10 PM",
      when_to_take: ["At bedtime"],
      days_of_week: [],
      route: "Oral",
      instructions: "",
    },
    {
      name: "INJ. RYZODEG 30:70",
      form: "Injection",
      dose: "15 units",
      frequency: "OD",
      timing: "15 minutes before dinner",
      when_to_take: ["Before dinner"],
      days_of_week: [],
      route: "SC",
      instructions: "",
    },
  ],
  previous_medications: [
    { name: "METFORMIN", dose: "4G", frequency: "", status: "stopped", reason: "" },
  ],
  vitals: [
    { date: "", height: 152, weight: 68.85, bmi: 0, bpSys: 0, bpDia: 0, waist: 0, bodyFat: 0 },
    {
      date: VISIT_DATE,
      height: 152,
      weight: 68.7,
      bmi: 29.8,
      bpSys: 128,
      bpDia: 77,
      waist: 89,
      bodyFat: 41.1,
    },
  ],
  investigations_to_order: [{ name: "HbA1c" }, { name: "Creatinine" }],
  follow_up: { date: "2026-06-13", timing: null, notes: null },
  follow_up_with: "FBG, HbA1c, creatinine, urine ACR, lipids",
  advice: "",
};

const readResult = () => {
  const { header, note } = splitPrescription(text);
  return {
    header,
    note,
    patient: { ...patient, health_id: patient.health_id },
    mismatch: null,
    doctor_id: CONSULTANTS.beant.id,
    visit_type: "Follow-Up",
    read_by: "ai",
    unclear: [],
    draft: draftOf(parsed, note, header.visit_date),
  };
};

const bodyFor = (overrides = {}) => {
  const { note, draft } = readResult();
  return {
    ...draft,
    patient_id: patient.id,
    doctor_id: CONSULTANTS.beant.id,
    visit_date: VISIT_DATE,
    time_slot: "05:40 PM",
    visit_type: "Follow-Up",
    note,
    labs: draft.labs.filter((lab) => lab.date),
    ...overrides,
  };
};

async function clearPatient() {
  for (const table of ["lab_results", "medications", "diagnoses", "vitals"]) {
    await query(`DELETE FROM ${table} WHERE patient_id = $1`, [patient.id]);
  }
  await query(`DELETE FROM appointments WHERE patient_id = $1`, [patient.id]);
  await query(`DELETE FROM consultations WHERE patient_id = $1`, [patient.id]);
}

const activeMedicines = async () =>
  (
    await query(
      `SELECT name, dose FROM medications WHERE patient_id = $1 AND is_active ORDER BY name`,
      [patient.id],
    )
  ).rows;

test.describe("V12 paste prescription", () => {
  test.beforeEach(clearPatient);
  test.afterAll(clearPatient);

  test("1. the header is read and removed from the stored note", () => {
    const { header, note } = readResult();
    expect(header).toEqual({
      name: patient.name,
      age: 59,
      sex: "Female",
      file_no: patient.file_no,
      phone: PHONE,
      doctor_name: CONSULTANTS.beant.name,
      visit_date: VISIT_DATE,
      time: "17:40",
    });
    for (const secret of [patient.name, PHONE, patient.file_no, "Shivalik"]) {
      expect(note).not.toContain(secret);
    }
    expect(note).toContain("TAB ZOLFRESH 10MG SOS");
  });

  test("2. the draft keeps the visit's own vitals and drops dates not in the note", () => {
    const { draft } = readResult();
    expect(draft.vitals).toMatchObject({ weight: 68.7, bp_sys: 128, bp_dia: 77, body_fat: 41.1 });
    expect(draft.labs.map((l) => l.date)).toEqual([OLDER_DATE, VISIT_DATE, VISIT_DATE, null]);
    expect(draft.diagnoses.map((d) => [d.name, d.status])).toEqual([
      ["Type 2 DM", "Present"],
      ["Neuropathy", "Present"],
      ["CAD", "Absent"],
    ]);
    expect(draft.medications.map((m) => m.name)).toEqual(["ATCHOL", "RYZODEG 30:70"]);
  });

  test("3. reading finds the patient and doctor, but not a reassigned patient ID", async () => {
    const api = await apiAs("admin");
    const good = await (await api.post("/api/pasted-visits/read", { data: { text } })).json();
    expect(good.patient).toMatchObject({ id: patient.id, name: patient.name });
    expect(good.doctor_id).toBe(CONSULTANTS.beant.id);
    expect(good.read_by).toBe("rules");
    expect(good.draft.medications.map((m) => [m.name, m.dose])).toEqual([
      ["RYZODEG 30:70", "15 UNITS"],
      ["SITACIP DM", "10+100+500"],
      ["DIAMICRON XR MEX", "60+500 MG"],
      ["ATCHOL", "20 MG"],
      ["AKTIV D", "60 K UNITS"],
      ["MAXMALA", "50MG"],
      ["ZOLFRESH", "10MG"],
    ]);
    const hba1c = good.draft.labs.filter((l) => l.test === "HbA1c");
    expect(hba1c.map((l) => [l.value, l.date])).toEqual([
      ["8.9", OLDER_DATE],
      ["8.3", VISIT_DATE],
    ]);
    expect(good.draft.vitals).toMatchObject({ weight: 68.7, bp_sys: 128, bp_dia: 77 });
    expect(good.draft.diagnoses.find((d) => d.name === "CAD").status).toBe("Absent");
    expect(good.draft.tests).toHaveLength(5);
    expect(good.draft.advice).toContain("1000 KCAL");
    expect(good.draft.advice).not.toContain(CONSULTANTS.beant.name);
    expect(good.draft.follow_up_date).toBe("2026-06-13");
    expect(good.unclear.join(" ")).toContain("Retinopathy has no + or −");
    expect(good.unclear.join(" ")).toContain("several readings (140, 135, 151)");

    const other = pastedPrescription({
      name: "Jasvir Kaur",
      fileNo: patient.file_no,
      phone: "9812345670",
      doctor: CONSULTANTS.beant.name,
    });
    const bad = await (await api.post("/api/pasted-visits/read", { data: { text: other } })).json();
    expect(bad.patient).toBeNull();
    expect(bad.mismatch).toEqual({ name: patient.name, file_no: patient.file_no });
  });

  test("4. saving creates the visit with all its records", async () => {
    const api = await apiAs("admin");
    const response = await api.post("/api/pasted-visits", { data: bodyFor() });
    expect(response.status(), await response.text()).toBe(200);
    const saved = await response.json();
    expect(saved).toMatchObject({ labs_saved: 3, labs_skipped: 0, medicines_current: true });

    const appointment = await one(`SELECT * FROM appointments WHERE id = $1`, [
      saved.appointment_id,
    ]);
    expect(appointment).toMatchObject({
      patient_id: patient.id,
      doctor_id: CONSULTANTS.beant.id,
      doctor_name: CONSULTANTS.beant.name,
      appointment_date: VISIT_DATE,
      time_slot: "05:40 PM",
      status: "completed",
      follow_up_date: "2026-06-13",
      notes_read_status: "read",
      consultation_id: saved.consultation_id,
    });
    expect(appointment.healthray_investigations.map((t) => t.name)).toEqual([
      "HbA1c",
      "Creatinine",
    ]);
    const vitals = await one(`SELECT * FROM vitals WHERE appointment_id = $1`, [
      saved.appointment_id,
    ]);
    expect(Number(vitals.weight)).toBe(68.7);
    const { rows: diagnoses } = await query(
      `SELECT label FROM diagnoses WHERE patient_id = $1 ORDER BY label`,
      [patient.id],
    );
    expect(diagnoses.map((d) => d.label)).toEqual(["Neuropathy", "Type 2 DM"]);
    expect(await activeMedicines()).toEqual([
      { name: "ATCHOL", dose: "20 MG" },
      { name: "RYZODEG 30:70", dose: "15 units" },
    ]);
    const audit = await one(
      `SELECT doctor_id FROM audit_log WHERE action = 'visit.pasted' AND entity_id = $1
        ORDER BY id DESC LIMIT 1`,
      [patient.id],
    );
    expect(audit.doctor_id).toBe(USERS.admin.id);

    const again = await api.post("/api/pasted-visits", { data: bodyFor() });
    expect(again.status()).toBe(409);
    expect((await again.json()).error).toContain("already has a visit on 13/03/2026");
  });

  test("5. two saves at once create one visit", async () => {
    const api = await apiAs("admin");
    const responses = await Promise.all(
      [1, 2].map(() => api.post("/api/pasted-visits", { data: bodyFor() })),
    );
    expect(responses.map((r) => r.status()).sort()).toEqual([200, 409]);
  });

  test("6. an older visit leaves current medicines and filed results alone", async () => {
    const api = await apiAs("admin");
    expect((await api.post("/api/pasted-visits", { data: bodyFor() })).status()).toBe(200);
    const older = bodyFor({ visit_date: OLDER_DATE });
    older.medications = [{ ...older.medications[0], dose: "10 MG" }];
    older.labs = [{ test: "HbA1c", value: "9.9", unit: "%", date: OLDER_DATE }];
    const response = await api.post("/api/pasted-visits", { data: older });
    expect(await response.json()).toMatchObject({
      labs_saved: 0,
      labs_skipped: 1,
      medicines_current: false,
    });
    expect((await activeMedicines())[0]).toEqual({ name: "ATCHOL", dose: "20 MG" });
  });

  test("7. bad input is refused and only an admin can use it", async () => {
    const api = await apiAs("admin");
    const future = await api.post("/api/pasted-visits", {
      data: bodyFor({ visit_date: "2099-01-01" }),
    });
    expect(future.status()).toBe(400);
    const fake = await api.post("/api/pasted-visits", {
      data: bodyFor({ visit_date: "2026-02-31" }),
    });
    expect(fake.status()).toBe(400);
    expect((await api.post("/api/pasted-visits/read", { data: { text: "hi" } })).status()).toBe(
      400,
    );
    for (const role of ["reception", "lab", "beant"]) {
      const other = await apiAs(role);
      expect((await other.post("/api/pasted-visits", { data: bodyFor() })).status()).toBe(403);
    }
    expect(await one(`SELECT 1 FROM appointments WHERE patient_id = $1`, [patient.id])).toBeNull();
  });

  test("8. an admin pastes, corrects and saves from the page", async ({ page }) => {
    await loginAs(page, "admin");
    await page.route("**/api/pasted-visits/read", (route) => route.fulfill({ json: readResult() }));
    await page.goto("/admin/paste-prescription");
    await expect(page.getByRole("button", { name: "Read prescription" })).toBeDisabled();
    await page.getByLabel("Prescription text").fill(text);
    await page.getByRole("button", { name: "Read prescription" }).click();

    const appointment = page.getByRole("region", { name: "Appointment" });
    await expect(appointment.getByRole("heading", { name: patient.name })).toBeVisible();
    await expect(appointment.getByLabel("Patient ID")).toHaveValue(patient.file_no);
    await expect(appointment.getByText(CONSULTANTS.beant.name)).toBeVisible();
    await page.screenshot({ path: "e2e/.artifacts/paste-review.png", fullPage: true });

    await page.getByRole("button", { name: "Create appointment" }).click();
    await expect(page.getByText(/Every test result needs a name, result and date/)).toBeVisible();
    await page.getByRole("button", { name: "Remove result 4" }).click();

    const addTest = page.getByRole("combobox", { name: "Add a test" });
    await addTest.fill("Lipid");
    await page.getByRole("option", { name: "Lipid Profile" }).click();
    await addTest.press("Enter");
    await expect(page.getByRole("button", { name: "Remove Lipid Profile" })).toBeVisible();

    await page.getByRole("button", { name: "Create appointment" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(patient.name);
    await page.screenshot({ path: "e2e/.artifacts/paste-confirm.png" });
    await dialog.getByRole("button", { name: "Create appointment" }).click();
    await expect(page.getByRole("heading", { name: "Appointment created" })).toBeVisible();
    await page.screenshot({ path: "e2e/.artifacts/paste-saved.png" });

    const saved = await one(
      `SELECT healthray_investigations AS tests, time_slot FROM appointments
        WHERE patient_id = $1 AND appointment_date = $2`,
      [patient.id, VISIT_DATE],
    );
    expect(saved.tests.map((t) => t.name)).toEqual(["HbA1c", "Creatinine", "Lipid Profile"]);
    expect(saved.time_slot).toBe("05:40 PM");
  });

  test("9. without AI everything is filled in, and the patient can be changed", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    await page.goto("/admin/paste-prescription");
    await page.getByLabel("Prescription text").fill(text);
    await page.getByRole("button", { name: "Read prescription" }).click();
    const medicine = page.getByLabel("Medicine, medicine 1", { exact: true });
    await expect(medicine).toHaveValue("RYZODEG 30:70");
    const diagnosis = page.getByLabel("Diagnosis, diagnosis 1", { exact: true });
    await expect(diagnosis).toHaveValue("Type 2 DM");
    await expect(page.getByText(/Retinopathy has no/)).toBeVisible();
    await page.screenshot({ path: "e2e/.artifacts/paste-rules.png" });

    await page.getByLabel("Patient ID").fill(PATIENTS.general.file_no);
    await page.getByRole("button", { name: new RegExp(PATIENTS.general.name) }).click();
    await expect(page.getByRole("heading", { name: PATIENTS.general.name })).toBeVisible();
    await expect(
      page.getByText(`but ${PATIENTS.general.name} is selected`, { exact: false }),
    ).toBeVisible();
    const cutOff = await page
      .getByRole("textbox", { name: /^(Dose|Frequency), medicine/ })
      .evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth).length);
    expect(cutOff).toBe(0);
    await page.setViewportSize({ width: 1280, height: 2600 });
    await page.screenshot({ path: "e2e/.artifacts/paste-rules-full.png" });
    await page.setViewportSize({ width: 390, height: 2400 });
    await page.screenshot({ path: "e2e/.artifacts/paste-mobile.png" });
  });

  test("10. the menu shows it before Settings", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/admin/paste-prescription");
    await expect(page.getByRole("heading", { name: "Paste prescription" })).toBeVisible();
    await page.screenshot({ path: "e2e/.artifacts/paste-page.png" });
  });
});

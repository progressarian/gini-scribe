import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient, insertRow } from "../helpers/builders.mjs";
import { query } from "../helpers/db.mjs";
import { isSearchable } from "../../shared/patientSearch.js";

const HINT = "Type at least 3 characters to search";
const NAME = "Zyqwen Om";
let patient;

test.describe.serial("G38 patient lookup starts at three characters", () => {
  test.beforeAll(async () => {
    patient = await buildPatient({ name: NAME });
    await insertRow("appointments", {
      patient_id: patient.id,
      file_no: patient.file_no,
      patient_name: patient.name,
      phone: patient.phone,
      doctor_name: "Dr E2E Banshali",
      appointment_date: "2026-01-05",
      status: "completed",
      visit_type: "OPD",
    });
  });

  test.afterAll(async () => {
    await query(`DELETE FROM appointments WHERE patient_id = $1`, [patient.id]);
    await query(`DELETE FROM patients WHERE id = $1`, [patient.id]);
  });

  test("1. one word of three characters is enough", () => {
    expect(["", "  ", "zy", "om zy", null].map(isSearchable)).toEqual(Array(5).fill(false));
    expect(["zyq", "om zyq"].map(isSearchable)).toEqual([true, true]);
  });

  test("2. the API answers short searches with an empty page", async () => {
    const api = await apiAs("reception_admin");
    const search = async (q) => {
      const res = await api.get(
        `/api/ghm-appointments?mode=lookup&q=${encodeURIComponent(q)}&page=1&limit=20`,
      );
      expect(res.status()).toBe(200);
      return res.json();
    };
    expect(await search("zy")).toMatchObject({ data: [], total: 0, totalPages: 0 });
    for (const q of ["zyq", "om zyq"]) {
      expect((await search(q)).data.map((row) => row.file_no)).toEqual([patient.file_no]);
    }
    await api.dispose();
  });

  test("3. the page asks for more characters, then finds the patient", async ({ page }) => {
    await loginAs(page, "reception_admin");
    await gotoReady(page, "/ghm?tab=lookup&q=zy", () => page.getByText(HINT));
    await page.goto("/ghm?tab=lookup&q=zyq");
    await expect(page.getByText(NAME).first()).toBeVisible();
    await expect(page.getByText(HINT)).toHaveCount(0);
  });
});

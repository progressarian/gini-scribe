import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const stamp = String(Date.now()).slice(-7);
const REF = `P_9${stamp}`;
const NEW_REF = `P_8${stamp}`;
const NAME = `Walkin Register ${stamp}`;
const ID_NAME = `Walkin Aadhaar ${stamp}`;

const patientByName = async (name) =>
  (await query(`SELECT * FROM patients WHERE name = $1`, [name])).rows;

async function openWalkIn(page) {
  await loginAs(page, "reception");
  await gotoReady(page, "/giniflow/station/reception", () =>
    page.getByRole("tab", { name: /^Arrivals/ }),
  );
  await page.getByRole("button", { name: "Walk-in", exact: true }).click();
  return page.locator(".wi-panel");
}

async function fillNewPatient(dialog, { name, age = "34", ref }) {
  await dialog.getByLabel("Full name").fill(name);
  await dialog.getByLabel("Age").fill(age);
  await dialog.getByLabel("Female", { exact: true }).check();
  if (ref !== undefined) await dialog.getByLabel("Ref no (HealthRay)").fill(ref);
  await dialog.getByRole("button", { name: "Came on their own" }).click();
}

test.describe.serial("G177 reception registers and edits a walk-in patient", () => {
  test("1. a new patient with a Ref no is registered and ready to check in", async ({ page }) => {
    const panel = await openWalkIn(page);
    await panel.getByRole("button", { name: "New patient" }).click();
    const dialog = page.getByRole("dialog", { name: "Register new patient" });
    await expect(dialog.getByLabel("Male", { exact: true })).toBeChecked();
    await page.screenshot({
      path: "e2e/.artifacts/reception-register-empty.png",
      animations: "disabled",
    });
    await fillNewPatient(dialog, { name: NAME, ref: REF.toLowerCase() });
    await expect(dialog.getByText("Who is answering?")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "हिन्दी" })).toHaveCount(0);
    await page.screenshot({
      path: "e2e/.artifacts/reception-register-patient.png",
      animations: "disabled",
    });
    await dialog.getByRole("button", { name: "Register patient" }).click();
    await expect(dialog).toHaveCount(0);

    const [saved] = await patientByName(NAME);
    expect(saved.ref_no).toBe(REF);
    expect(saved.file_no).toMatch(/^P_\d+$/);
    const consents = await query(`SELECT 1 FROM patient_consents WHERE patient_id = $1`, [
      saved.id,
    ]);
    expect(consents.rowCount).toBe(0);

    const row = panel.locator(".wi-row").filter({ hasText: NAME });
    await expect(row).toContainText(`Ref ${REF}`);
    await expect(row.getByRole("button", { name: "Check in" })).toBeEnabled();
    await page.screenshot({ path: "e2e/.artifacts/reception-walkin-registered.png" });

    await panel.getByRole("textbox").fill(REF);
    await expect(panel.locator(".wi-row").filter({ hasText: NAME })).toHaveCount(1);
  });

  test("2. reception edits the patient's phone and Ref no", async ({ page }) => {
    const panel = await openWalkIn(page);
    await panel.getByRole("textbox").fill(REF);
    const row = panel.locator(".wi-row").filter({ hasText: NAME });
    await row.getByRole("button", { name: `Edit ${NAME}` }).click();
    const dialog = page.getByRole("dialog", { name: "Edit patient" });
    await expect(dialog).toContainText(NAME);
    await expect(dialog.getByLabel("Female", { exact: true })).toBeChecked();
    await expect(dialog.getByLabel("Ref no (HealthRay)")).toHaveValue(REF);
    await dialog.getByLabel("Phone (WhatsApp)").fill("9876501234");
    await dialog.getByLabel("Ref no (HealthRay)").fill(NEW_REF);
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(dialog).toHaveCount(0);

    const [saved] = await patientByName(NAME);
    expect(saved.ref_no).toBe(NEW_REF);
    expect(saved.phone).toBe("919876501234");
  });

  test("3. a Ref no that belongs to someone else is refused under the field", async ({ page }) => {
    const other = await buildPatient({ name: `Other Holder ${stamp}` });
    await query(`UPDATE patients SET ref_no = $2 WHERE id = $1`, [other.id, `P_7${stamp}`]);
    const panel = await openWalkIn(page);
    await panel.getByRole("button", { name: "New patient" }).click();
    const dialog = page.getByRole("dialog", { name: "Register new patient" });
    await fillNewPatient(dialog, { name: `Dup Ref ${stamp}`, ref: `P_7${stamp}` });
    await dialog.getByRole("button", { name: "Register patient" }).click();
    await expect(dialog.getByRole("alert").filter({ hasText: "already belongs to" })).toContainText(
      `Other Holder ${stamp}`,
    );
    expect(await patientByName(`Dup Ref ${stamp}`)).toHaveLength(0);
  });

  test("4. a badly formatted Ref no blocks saving", async ({ page }) => {
    const panel = await openWalkIn(page);
    await panel.getByRole("button", { name: "New patient" }).click();
    const dialog = page.getByRole("dialog", { name: "Register new patient" });
    await fillNewPatient(dialog, { name: `Bad Ref ${stamp}`, ref: "12345" });
    await expect(dialog.getByText("Ref no must be P_ followed by digits")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Register patient" })).toBeDisabled();
    const age = dialog.getByLabel("Age");
    const dob = dialog.getByLabel("Date of birth");
    await age.fill("");
    await dob.fill("15/06/1990");
    await dob.press("Enter");
    const expectedAge = String(
      new Date().getFullYear() - 1990 - (new Date() < new Date(new Date().getFullYear(), 5, 15)),
    );
    await expect(age).toHaveValue(expectedAge);
    await age.fill("41");
    await expect(dob).toHaveValue("");
    await dialog.getByRole("button", { name: "No Aadhaar? Use another govt ID" }).click();
    const idType = dialog.getByRole("button", { name: /Govt ID type/ });
    await idType.click();
    await page.getByRole("option", { name: "Passport" }).click();
    await expect(idType).toContainText("Passport");
  });

  test("5. the API refuses a bad or taken Ref no", async () => {
    const api = await apiAs("reception");
    const noConsent = await api.post("/api/patients", {
      data: {
        name: `Api NoConsent ${stamp}`,
        age: 40,
        sex: "Male",
        registration: "desk",
        referral_source: { answer_type: "none_self" },
      },
    });
    expect(noConsent.status()).toBe(400);
    expect((await noConsent.json()).fields.consent_messages).toBeTruthy();
    const bad = await api.post("/api/patients", {
      data: { name: `Api Bad ${stamp}`, ref_no: "X123", allow_unattributed: true },
    });
    expect(bad.status()).toBe(400);
    const [holder] = await patientByName(NAME);
    const taken = await api.put(`/api/patients/${(await buildPatient()).id}`, {
      data: { ref_no: holder.ref_no },
    });
    expect(taken.status()).toBe(409);
    expect((await taken.json()).field).toBe("ref_no");
    const details = await api.get(`/api/patients/${holder.id}/registration`);
    expect((await details.json()).ref_no).toBe(NEW_REF);
    await api.dispose();
  });

  test("6. an Aadhaar number registers without a photo", async ({ page }) => {
    const panel = await openWalkIn(page);
    await panel.getByRole("button", { name: "New patient" }).click();
    const dialog = page.getByRole("dialog", { name: "Register new patient" });
    await fillNewPatient(dialog, { name: ID_NAME });
    await dialog.getByLabel("Aadhaar number (optional)").fill("234567890123");
    await expect(dialog.getByText("Aadhaar scan (optional)")).toBeVisible();
    await dialog.getByRole("button", { name: "Register patient" }).click();
    await expect(dialog).toHaveCount(0);
    const [saved] = await patientByName(ID_NAME);
    expect(saved.aadhaar).toBeTruthy();
    expect(saved.aadhaar).not.toContain("234567890123");
  });

  test("7. editing offers category, ID and referral and saves them", async ({ page }) => {
    const [before] = await patientByName(ID_NAME);
    const panel = await openWalkIn(page);
    await panel.getByRole("textbox").fill(before.file_no);
    await panel.getByRole("button", { name: `Edit ${ID_NAME}` }).click();
    const dialog = page.getByRole("dialog", { name: "Edit patient" });
    await expect(dialog.getByText("Saved, ends in 0123. Leave blank to keep it.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Upload file" })).toBeVisible();
    await dialog.getByRole("button", { name: /Patient category/ }).click();
    await page.getByRole("option", { name: "Senior Citizen" }).click();
    await dialog.getByRole("button", { name: "Someone else" }).click();
    await expect(dialog.getByRole("button", { name: "Save changes" })).toBeDisabled();
    await dialog.getByPlaceholder("Who told them about us?").fill("Neighbour");
    await page.screenshot({
      path: "e2e/.artifacts/reception-edit-patient.png",
      animations: "disabled",
    });
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(dialog).toHaveCount(0);

    const [after] = await patientByName(ID_NAME);
    expect(after.scheme_code).toBe("senior_citizen");
    expect(after.aadhaar).toBe(before.aadhaar);
    const { rows } = await query(
      `SELECT answer_type, free_text FROM crm.patient_referral_sources WHERE patient_id = $1`,
      [after.id],
    );
    expect(rows).toEqual([{ answer_type: "free_text", free_text: "Neighbour" }]);
  });

  test("8. the API checks ID edits and never returns the full number", async () => {
    const [holder] = await patientByName(ID_NAME);
    const api = await apiAs("reception");
    const edit = (data) =>
      api.put(`/api/patients/${holder.id}`, { data: { registration: "desk", ...data } });
    const shortAadhaar = await edit({ aadhaar: "1234" });
    expect(shortAadhaar.status()).toBe(400);
    expect((await shortAadhaar.json()).fields.aadhaar).toBeTruthy();
    const noCard = await edit({ scheme_code: "cghs", scheme_ref: "" });
    expect(noCard.status()).toBe(400);
    expect((await noCard.json()).fields.scheme_ref).toBeTruthy();
    expect((await edit({ scheme_code: "cghs", scheme_ref: "CG-778899" })).status()).toBe(200);
    expect((await patientByName(ID_NAME))[0].id_pending).toBe(true);
    const details = await (await api.get(`/api/patients/${holder.id}/registration`)).text();
    expect(details).toContain("0123");
    expect(details).not.toContain("234567890123");
    expect(details).not.toContain("CG-778899");
    expect((await edit({ scheme_code: "" })).status()).toBe(200);
    await api.dispose();
  });
});

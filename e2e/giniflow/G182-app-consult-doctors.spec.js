import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient, unique } from "../helpers/builders.mjs";
import { one, query } from "../helpers/db.mjs";
import { patientApi } from "../helpers/patientApi.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

// "Consult a doctor" in the patient app: departments and their doctors come
// from /settings/app, the patient asks for one doctor, and the request on
// /desk-requests names that doctor.
const tag = unique("G182");
const contexts = [];
let admin;
let patient;
let app;

const istDay = (offset) =>
  new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA", {
    timeZone: "Asia/Kolkata",
  });
// Next day the hospital is open (not a Sunday), at least `offset` days ahead.
const openDay = (offset) => {
  for (let d = offset; ; d += 1) {
    const day = istDay(d);
    if (new Date(`${day}T00:00:00Z`).getUTCDay() !== 0) return day;
  }
};
const DAY = openDay(5);

const catalog = async () =>
  (await (await app.get(`/api/patient/app/service-catalog/${patient.id}`)).json()).services;
const department = async (name) => (await catalog()).doctor.find((d) => d.name === name);
const ask = (optionId, serviceId = "doctor", date = DAY) =>
  app.post("/api/patient/app/service-requests", {
    data: { patientId: patient.id, serviceId, date, ...(optionId ? { optionId } : {}) },
  });
const deskList = async (params = "") =>
  (await (await admin.get(`/api/service-requests?team=desk${params}`)).json()).items;

test.describe.serial("G182 app consult doctors", () => {
  test.beforeAll(async () => {
    admin = await apiAs("admin");
    patient = await buildPatient({
      name: `Consult ${tag}`,
      file_no: unique("G182F"),
      phone: `7${String(Math.random()).slice(2, 11)}`,
    });
    app = await patientApi(patient);
    contexts.push(admin, app);
  });

  test.afterAll(async () => {
    await query(`DELETE FROM app_service_requests WHERE patient_id = $1`, [patient.id]);
    await query(`DELETE FROM app_service_options WHERE service_id = 'doctor' AND name LIKE $1`, [
      `%${tag}%`,
    ]);
    await query(`UPDATE app_service_options SET is_active = TRUE WHERE service_id = 'doctor'`);
    await query(`DELETE FROM patients WHERE id = $1`, [patient.id]);
    await Promise.all(contexts.map((c) => c.dispose()));
  });

  test("the consultant list is seeded as departments with their doctors", async () => {
    const departments = (await catalog()).doctor;
    expect(departments.map((d) => d.name)).toEqual([
      "Diabetes",
      "Internal medicine",
      "Orthopaedics",
      "Pulmonology and critical care",
      "Gastroenterology",
      "Neurology",
      "Nephrology",
      "Urology",
      "General, plastic and aesthetic surgery",
      "Obstetrics and gynaecology",
      "Anaesthesiology",
    ]);
    expect(departments.flatMap((d) => d.children)).toHaveLength(16);
    const diabetes = departments[0];
    expect(diabetes.plan).toBe("group");
    expect(diabetes.children.map((c) => c.name)).toEqual([
      "Dr. Beant Kaur",
      "Dr. Simranpreet Kaur",
    ]);
    expect(diabetes.children[0].description).toContain("Diabetologist");
    const medicine = departments[1];
    expect(medicine.children.map((c) => c.name)).toEqual([
      "Dr. Atul Mahajan",
      "Dr. Jatin Garg",
      "Dr. Saptarghya Mandal",
      "Dr. Anshul Sharma",
    ]);
  });

  test("a request names the doctor and reaches the desk list", async () => {
    const beant = (await department("Diabetes")).children[0];
    const response = await ask(beant.id);
    expect(response.status()).toBe(201);
    const made = await response.json();
    expect(made).toMatchObject({
      service_id: "doctor",
      service_name: "Doctor consultation",
      category: "doctor",
      option_id: beant.id,
      option_name: "Diabetes · Dr. Beant Kaur",
      requested_date: DAY,
      status: "pending",
    });
    const row = (await deskList("&status=pending")).find((r) => r.id === made.id);
    expect(row).toMatchObject({
      patient_id: patient.id,
      option_name: "Diabetes · Dr. Beant Kaur",
      service_name: "Doctor consultation",
      category: "doctor",
    });
  });

  test("the desk can find requests by the doctor's name", async () => {
    const found = await deskList("&q=Beant%20Kaur");
    expect(found.some((r) => r.patient_id === patient.id)).toBe(true);
    const none = await deskList(`&q=${tag}-nobody`);
    expect(none).toHaveLength(0);
  });

  test("one open request per doctor, another doctor is a new request", async () => {
    const [beant, simran] = (await department("Diabetes")).children;
    const again = await ask(beant.id);
    expect(again.status()).toBe(409);
    const second = await ask(simran.id);
    expect(second.status()).toBe(201);
    expect((await second.json()).option_name).toBe("Diabetes · Dr. Simranpreet Kaur");
    const rows = await one(
      `SELECT count(*)::int AS n FROM app_service_requests
        WHERE patient_id = $1 AND service_id = 'doctor' AND status = 'pending'`,
      [patient.id],
    );
    expect(rows.n).toBe(2);
  });

  test("a doctor switched off, or one from another service, cannot be asked for", async () => {
    const ortho = (await department("Orthopaedics")).children[0];
    const off = await admin.patch(`/api/app-service-options/${ortho.id}`, {
      data: { is_active: false },
    });
    expect(off.status()).toBe(200);
    // Its only doctor is hidden, so the department leaves the app too.
    expect(await department("Orthopaedics")).toBeUndefined();
    const refused = await ask(ortho.id);
    expect(refused.status()).toBe(400);
    expect((await refused.json()).error).toContain("no longer offered");
    await admin.patch(`/api/app-service-options/${ortho.id}`, { data: { is_active: true } });
    expect((await department("Orthopaedics")).children).toHaveLength(1);

    const physio = await one(
      `SELECT id FROM app_service_options WHERE service_id = 'physio' AND plan <> 'group' LIMIT 1`,
    );
    await query(`UPDATE app_service_options SET is_active = TRUE WHERE id = $1`, [physio.id]);
    const wrong = await ask(physio.id);
    expect(wrong.status()).toBe(400);
    const group = await department("Neurology");
    const asGroup = await ask(group.id);
    expect(asGroup.status()).toBe(400);
  });

  test("staff add a department and a doctor from the website", async () => {
    const dept = await admin.post("/api/app-service-options", {
      data: { service_id: "doctor", name: `Cardiology ${tag}`, plan: "group", is_active: true },
    });
    expect(dept.status()).toBe(201);
    const deptRow = await dept.json();
    const doc = await admin.post("/api/app-service-options", {
      data: {
        service_id: "doctor",
        parent_id: deptRow.id,
        name: `Dr. Heart ${tag}`,
        description: "DM Cardiology",
        plan: "single",
        price: 800,
        is_active: true,
      },
    });
    expect(doc.status()).toBe(201);
    const shown = await department(`Cardiology ${tag}`);
    expect(shown.children).toEqual([
      expect.objectContaining({
        name: `Dr. Heart ${tag}`,
        description: "DM Cardiology",
        price: 800,
        plan: "single",
      }),
    ]);
    const asked = await ask(shown.children[0].id);
    expect(asked.status()).toBe(201);
    expect(await asked.json()).toMatchObject({
      option_name: `Cardiology ${tag} · Dr. Heart ${tag}`,
      quoted_price: 800,
    });
  });

  test("older app versions can still ask by specialty without a doctor", async () => {
    const response = await ask(null, "diabetes", openDay(9));
    expect(response.status()).toBe(201);
    expect(await response.json()).toMatchObject({
      service_name: "Diabetes doctor",
      option_name: null,
    });
  });

  test("the website shows the doctors list and the doctor asked for", async ({ page }) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/settings/app/doctor", () =>
      page.getByRole("heading", { name: "Doctors" }),
    );
    const table = page.getByRole("table", { name: "Doctors options" });
    await expect(table.getByText("Dr. Beant Kaur", { exact: true })).toBeVisible();
    await expect(table.getByText("Internal medicine", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add department or doctor" })).toBeVisible();

    // A doctor typed on the list as "DR. e2e rahul" is the /ghm doctor "Dr E2E Rahul".
    const parent = await one(
      `SELECT id FROM app_service_options WHERE service_id = 'doctor' AND name = $1`,
      [`Cardiology ${tag}`],
    );
    const added = await admin.post("/api/app-service-options", {
      data: {
        service_id: "doctor",
        parent_id: parent.id,
        name: "DR. e2e rahul",
        plan: "single",
        is_active: true,
      },
    });
    expect(added.status()).toBe(201);
    expect((await ask((await added.json()).id, "doctor", openDay(12))).status()).toBe(201);

    await gotoReady(page, "/desk-requests", () =>
      page.getByRole("heading", { name: "Desk requests" }),
    );
    await page.getByRole("tab", { name: /App bookings/ }).click();
    const list = page.getByRole("table", { name: "Booking requests from the app" });
    await expect(list.getByText("Diabetes · Dr. Beant Kaur").first()).toBeVisible();
    const row = list.getByRole("row").filter({ hasText: "DR. e2e rahul" });
    await expect(row).toContainText(`Consult ${tag}`);

    // The slot form opens on the doctor the patient asked for.
    await row.getByRole("button", { name: /^Offer a slot to/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(`Cardiology ${tag} · DR. e2e rahul`);
    await expect(dialog.getByLabel("Doctor", { exact: true })).toContainText(
      CONSULTANTS.rahul.name,
    );
  });
});

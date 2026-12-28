import { test, expect } from "@playwright/test";
import { buildPatient, insertRow, unique } from "../helpers/builders.mjs";
import { query } from "../helpers/db.mjs";
import { patientApi } from "../helpers/patientApi.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { notifyPrescription } =
  await import("../../server/services/patientApp/prescriptionNotice.js");
const { setCategory } = await import("../../server/services/patientApp/notificationRules.js");

const tag = unique("G225");
const patients = [];
const day = (n) =>
  new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

const person = async (label) => {
  const patient = await buildPatient({
    name: `${label} ${tag}`,
    phone: `7${String(Math.random()).slice(2, 11)}`,
  });
  patients.push(patient.id);
  await insertRow("patient_push_tokens", {
    patient_id: patient.id,
    fcm_token: `ExponentPushToken[${unique(tag)}]`,
    platform: "android",
  });
  return patient;
};
const inbox = async (patient) => {
  const api = await patientApi(patient);
  const body = await (await api.get(`/api/patient/app/notifications/${patient.id}`)).json();
  await api.dispose();
  return body.items;
};
const pushesDuring = async (work) => {
  const realFetch = globalThis.fetch;
  const pushes = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("exp.host")) pushes.push(...JSON.parse(init.body));
    return Response.json({ data: [{ status: "ok" }] });
  };
  try {
    await work();
  } finally {
    globalThis.fetch = realFetch;
  }
  return pushes;
};

test.describe.serial("G225 prescription notices", () => {
  test.afterEach(() => query(`DELETE FROM app_notification_categories`));
  test.afterAll(async () => {
    await query(`DELETE FROM patient_notifications WHERE patient_id = ANY($1::int[])`, [patients]);
    await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [patients]);
  });

  test("1. today's prescription alerts once, however often it is saved", async () => {
    const p = await person("Once");
    const save = () => notifyPrescription({ patientId: p.id, day: day(0) });
    const pushes = await pushesDuring(async () => {
      await Promise.all([save(), save(), save()]);
      await save();
    });
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({
      title: "Your prescription is ready",
      data: {
        type: "prescription",
        category: "medicine",
        patientId: p.id,
        prescriptionDay: day(0),
      },
    });
    const items = await inbox(p);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      alert_type: "prescription",
      data: { prescriptionDay: day(0) },
    });
  });

  test("2. an old prescription saved again says nothing", async () => {
    const p = await person("Old");
    const pushes = await pushesDuring(() => notifyPrescription({ patientId: p.id, day: day(-1) }));
    expect(pushes).toHaveLength(0);
    expect(await inbox(p)).toHaveLength(0);
  });

  test("3. every doctor edit alerts", async () => {
    const p = await person("Edited");
    const pushes = await pushesDuring(async () => {
      await notifyPrescription({ patientId: p.id, day: day(0) });
      await notifyPrescription({ patientId: p.id, day: day(0), edited: true });
      await notifyPrescription({ patientId: p.id, day: day(0), edited: true });
    });
    expect(pushes.map((x) => x.data.type)).toEqual([
      "prescription",
      "prescription_update",
      "prescription_update",
    ]);
  });

  test("4. the Medicines switch stops it", async () => {
    const p = await person("Off");
    await setCategory("medicine", false, null);
    const pushes = await pushesDuring(() => notifyPrescription({ patientId: p.id, day: day(0) }));
    expect(pushes).toHaveLength(0);
    expect(await inbox(p)).toHaveLength(0);
  });
});

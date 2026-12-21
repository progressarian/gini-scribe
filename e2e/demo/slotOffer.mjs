process.env.E2E_API_PORT ??= "3111";
process.env.E2E_WEB_PORT ??= "3110";

const { TEST_DATABASE_URL } = await import("../setup/guard.mjs");
process.env.DATABASE_URL = TEST_DATABASE_URL;
const { closePool, one, query } = await import("../helpers/db.mjs");
const { apiAs } = await import("../helpers/auth.mjs");
const { buildPatient } = await import("../helpers/builders.mjs");
const { patientApi } = await import("../helpers/patientApi.mjs");
const { resetDatabase } = await import("../setup/reset.mjs");
const { WEB_URL } = await import("../setup/testEnv.mjs");
const { CONSULTANTS } = await import("../fixtures/data.mjs");

const NAME = "Demo Patient";
const doctor = CONSULTANTS.rahul;
const isoAhead = (n) =>
  new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const weekdayAhead = (n) =>
  new Date(`${isoAhead(n)}T00:00:00Z`).getUTCDay() === 0 ? isoAhead(n + 1) : isoAhead(n);

const must = async (res) => {
  const body = await res.json().catch(() => ({}));
  if (!res.ok()) throw new Error(body.error || `Request failed (${res.status()})`);
  return body;
};

async function demoPatient() {
  const patient = await one(
    `SELECT id, name, phone, file_no FROM patients WHERE name LIKE $1 ORDER BY id DESC LIMIT 1`,
    [`${NAME}%`],
  );
  if (!patient) throw new Error('No demo patient yet. Run "new" first.');
  return patient;
}

async function openSchedule() {
  const desk = await apiAs("admin");
  const hours = [1, 2, 3, 4, 5, 6].map((weekday) => ({
    weekday,
    start: "10:00",
    end: "13:00",
    slotMinutes: 60,
    capNew: 1,
    capFollowup: 2,
    capWalkin: 0,
  }));
  await must(
    await desk.post(`/api/doctors/${doctor.id}/slot-templates`, {
      data: { effective_from: isoAhead(0), template: { partialLast: "drop", hours, breaks: [] } },
    }),
  );
  await desk.dispose();
}

async function asPatient(work) {
  const patient = await demoPatient();
  const app = await patientApi(patient);
  try {
    return await work(app, patient);
  } finally {
    await app.dispose();
  }
}

const requestsOf = async (app, patient) =>
  (await must(await app.get(`/api/patient/app/service-requests/${patient.id}`))).items;

const waitingOffer = async (app, patient) => {
  const request = (await requestsOf(app, patient)).find((r) => r.offer?.status === "waiting");
  if (!request) throw new Error("No offer is waiting for this patient. Send one from the desk.");
  return request;
};

const commands = {
  async new() {
    const staff = await one(`SELECT 1 AS ok FROM doctors WHERE id = $1`, [doctor.id]);
    if (!staff) await resetDatabase();
    await openSchedule();
    const patient = await buildPatient({
      name: `${NAME} ${String(Date.now()).slice(-4)}`,
      phone: `7${String(Math.random()).slice(2, 11)}`,
    });
    const app = await patientApi(patient);
    await must(
      await app.post("/api/patient/app/service-requests", {
        data: { patientId: patient.id, serviceId: "diabetes", date: weekdayAhead(3) },
      }),
    );
    await app.dispose();
    console.log(`${patient.name} asked for a Diabetes doctor on ${weekdayAhead(3)}.`);
    console.log(`Open ${WEB_URL}/desk-requests?tab=services and choose ${doctor.name}.`);
  },
  show: () =>
    asPatient(async (app, patient) => {
      console.log(`${patient.name} sees:`);
      for (const r of await requestsOf(app, patient)) {
        const offer = r.offer
          ? `offer ${r.offer.status}: ${r.offer.date}, ${r.offer.doctor_name}, ${r.offer.time_slot}`
          : "no offer";
        const booking = r.booked_date
          ? `booked ${r.booked_date}, ${r.doctor_name}, ${r.time_slot}`
          : "not booked";
        console.log(`  ${r.service_name}: ${r.status}, ${offer}, ${booking}`);
      }
      const { items } = await must(await app.get(`/api/patient/app/notifications/${patient.id}`));
      console.log("Notification centre:");
      if (!items.length) console.log("  empty");
      for (const n of items)
        console.log(`  [${n.status === "pending" ? "unread" : "read"}] ${n.title}. ${n.message}`);
    }),
  accept: () =>
    asPatient(async (app, patient) => {
      const { id, offer } = await waitingOffer(app, patient);
      const saved = await must(
        await app.post(
          `/api/patient/app/service-requests/${patient.id}/${id}/offer/${offer.id}/accept`,
        ),
      );
      console.log(`Booked: ${saved.booked_date}, ${saved.doctor_name}, ${saved.time_slot}`);
    }),
  fill: () =>
    asPatient(async (app, patient) => {
      const { offer } = await waitingOffer(app, patient);
      for (const type of ["New Patient", "Follow-Up", "Follow-Up"]) {
        const other = await buildPatient({
          name: `Slot Filler ${String(Math.random()).slice(2, 6)}`,
          phone: `7${String(Math.random()).slice(2, 11)}`,
        });
        await query(
          `INSERT INTO appointments (patient_id, patient_name, file_no, doctor_name,
                                     appointment_date, time_slot, visit_type, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'scheduled')`,
          [
            other.id,
            other.name,
            other.file_no,
            offer.doctor_name,
            offer.date,
            offer.time_slot,
            type,
          ],
        );
      }
      console.log(`Filled ${offer.date}, ${offer.time_slot} with other patients.`);
    }),
};

const command = commands[process.argv[2]];
try {
  if (!command) throw new Error("Use one of: new, show, accept, fill");
  await command();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await closePool();
}

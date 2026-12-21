import { buildPatient, insertRow } from "../helpers/builders.mjs";
import { closePool, query } from "../helpers/db.mjs";

const PREFIX = "HomeDemo ";
const ADDRESS = {
  address_house: "12",
  address_street: "Phase 7",
  address_landmark: "Near Park",
  address_pincode: "160062",
};
const isoAhead = (n) =>
  new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

const OPEN = isoAhead(5);
const YELLOW = isoAhead(6);
const FULL = isoAhead(7);
const VISIT = isoAhead(20);

let phone = 7000000000;
const person = (name) => buildPatient({ name: `${PREFIX}${name}`, phone: String((phone += 1)) });

async function booking(name, day) {
  const patient = await person(name);
  return insertRow("appointments", {
    patient_id: patient.id,
    file_no: patient.file_no,
    patient_name: patient.name,
    phone: patient.phone,
    doctor_name: "Dr E2E Banshali",
    appointment_date: VISIT,
    status: "scheduled",
    visit_type: "Follow-Up",
    home_collection: true,
    home_collection_date: day,
  });
}

async function request(name, day, collection = "home") {
  const patient = await person(name);
  await insertRow("lab_test_requests", {
    patient_id: patient.id,
    test_names: ["HbA1c", "Lipid Profile"],
    collection_type: collection,
    preferred_collection_date: day,
    ...(collection === "home" ? ADDRESS : {}),
  });
}

async function clear() {
  const people = `(SELECT id FROM patients WHERE name LIKE '${PREFIX}%')`;
  await query(`DELETE FROM lab_test_requests WHERE patient_id IN ${people}`);
  await query(`DELETE FROM app_date_requests WHERE patient_id IN ${people}`);
  await query(`DELETE FROM patient_notifications WHERE patient_id IN ${people}`);
  await query(
    `UPDATE appointments SET status = 'cancelled', home_collection = FALSE,
            home_collection_date = NULL
      WHERE patient_id IN ${people}`,
  );
}

async function seed() {
  await clear();
  await query(
    `INSERT INTO giniflow_home_collection_limits (id, allowed_per_day, max_per_day)
     VALUES (1, 2, 4)
     ON CONFLICT (id) DO UPDATE SET allowed_per_day = 2, max_per_day = 4`,
  );
  for (const n of [1, 2, 3]) await booking(`Booked Yellow ${n}`, YELLOW);
  for (const n of [1, 2, 3, 4]) await booking(`Booked Full ${n}`, FULL);
  await request("Asks Open Day", OPEN);
  await request("Asks Yellow Day", YELLOW);
  await request("Asks Full Day", FULL);
  await request("Asks Hospital", OPEN, "hospital");
  await request("Reject Me", OPEN);
  const mover = await booking("Wants New Date", OPEN);
  await insertRow("app_date_requests", {
    patient_id: mover.patient_id,
    kind: "lab",
    appointment_id: mover.id,
    collection: "home",
    from_date: OPEN,
    requested_date: isoAhead(8),
  });
  console.log(`Demo ready. Allowed 2, max 4 per day.
  Open day:   ${OPEN}
  Yellow day: ${YELLOW} (3 booked)
  Full day:   ${FULL} (4 booked)`);
}

async function notices() {
  const { rows } = await query(
    `SELECT p.name, n.title, n.message FROM patient_notifications n
       JOIN patients p ON p.id = n.patient_id
      WHERE p.name LIKE '${PREFIX}%' ORDER BY n.id`,
  );
  if (!rows.length) console.log("No notifications yet.");
  for (const r of rows) console.log(`${r.name}\n  ${r.title}\n  ${r.message}\n`);
}

try {
  await (process.argv[2] === "notices" ? notices() : seed());
} finally {
  await closePool();
}

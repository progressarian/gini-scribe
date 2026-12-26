import "../loadEnv.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pool from "../config/db.js";
import { getGenieDb } from "../services/genieImport.js";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const withVitals = args.includes("--with-vitals");
const withTests = args.includes("--with-tests");
const listFile = args.find((arg) => !arg.startsWith("--"));
if (!listFile) {
  console.error(
    "Usage: node server/scripts/delete-unvisited-gni-patients.mjs <list.txt> [--with-vitals] [--with-tests] [--apply]",
  );
  process.exit(1);
}

const BATCH = 20;
const PAUSE_MS = 300;
const UNUSED_VISIT = ["no_show", "abandoned", "cancelled"];
const SECRET_FIELDS = ["password_hash", "otp_code", "verification_token"];
const KEPT_AS_WRITTEN = new Set(["patient_access_log"]);
const BOOKING_DATA = new Set([
  "appointments",
  "giniflow_visits",
  "obt_call_assignments",
  "call_claim_sessions",
  "appointment_change_log",
  "booking_approvals",
  "giniflow_visit_steps",
  "giniflow_visit_events",
]);
const VITALS_DATA = ["giniflow_vitals", "vitals", "giniflow_test_cancellations"];
if (withVitals) VITALS_DATA.forEach((tbl) => BOOKING_DATA.add(tbl));
const TEST_DATA = ["report_share_links", "lab_results", "documents"];
const TEST_ORDER_DATA = [
  "giniflow_lab_orders",
  "giniflow_lab_order_tests",
  "giniflow_lab_order_events",
];
if (withTests) [...TEST_DATA, ...TEST_ORDER_DATA].forEach((tbl) => BOOKING_DATA.add(tbl));
const reportsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../reports");

const readNumbers = () => {
  const lines = fs.readFileSync(path.resolve(listFile), "utf8").split(/\s+/).filter(Boolean);
  const wrong = lines.filter((line) => !/^GNI-\d+$/.test(line));
  if (wrong.length) throw new Error(`not a GNI number: ${wrong.join(", ")}`);
  return [...new Set(lines)];
};

const linksTo = async (target) => {
  const { rows } = await pool.query(
    `SELECT DISTINCT k.conrelid::regclass::text AS tbl, a.attname AS col,
            format_type(a.atttypid, NULL) AS type
       FROM pg_constraint k
       JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
      WHERE k.contype = 'f' AND k.confrelid = $1::regclass`,
    [target],
  );
  return rows;
};

const patientColumns = async () => {
  const { rows } = await pool.query(
    `SELECT CASE WHEN c.table_schema = 'public' THEN quote_ident(c.table_name)
                 ELSE quote_ident(c.table_schema) || '.' || quote_ident(c.table_name) END AS tbl,
            c.column_name AS col, c.data_type AS type
       FROM information_schema.columns c
       JOIN information_schema.tables t
         ON t.table_schema = c.table_schema AND t.table_name = c.table_name
        AND t.table_type = 'BASE TABLE'
      WHERE c.table_schema IN ('public', 'crm') AND c.column_name = 'patient_id'
        AND c.data_type IN ('integer', 'bigint')`,
  );
  const known = new Map(
    [...rows, ...(await linksTo("public.patients"))].map((row) => [`${row.tbl}.${row.col}`, row]),
  );
  return [...known.values()].filter(({ tbl }) => !KEPT_AS_WRITTEN.has(tbl));
};

const rowsLinked = async (client, columns, ids) => {
  if (!ids.length || !columns.length) return [];
  const { rows } = await client.query(
    columns
      .map(
        ({ tbl, col, type }) =>
          `SELECT '${tbl}' AS tbl, x.${col}::text AS owner, to_jsonb(x) AS row
             FROM ${tbl} x WHERE x.${col} = ANY($1::text[]::${type}[])`,
      )
      .join(" UNION ALL "),
    [ids.map(String)],
  );
  return rows;
};

const appHolders = async (patients) => {
  const app = getGenieDb();
  if (!app) throw new Error("the patient app database cannot be checked");
  const { data, error } = await app
    .from("patients")
    .select("gini_patient_id")
    .in("gini_patient_id", [
      ...patients.map((p) => String(p.id)),
      ...patients.map((p) => p.file_no),
    ]);
  if (error) throw new Error("the patient app database cannot be checked");
  return new Set(data.map((row) => row.gini_patient_id));
};

const links = {
  patient: await patientColumns(),
  appointment: await linksTo("public.appointments"),
  visit: await linksTo("public.giniflow_visits"),
  order: await linksTo("public.giniflow_lab_orders"),
  document: await linksTo("public.documents"),
  result: await linksTo("public.lab_results"),
};

const deleteBatch = async (client, numbers) => {
  const { rows: patients } = await client.query(
    `SELECT * FROM patients WHERE file_no = ANY($1) ORDER BY file_no FOR UPDATE`,
    [numbers],
  );
  const { rows: clock } = await client.query(
    `SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS today`,
  );
  const inApp = await appHolders(patients);
  const { rows: sessions } = await client.query(
    `SELECT patient_ref FROM auth_sessions
      WHERE patient_db = 'hospital' AND patient_ref = ANY($1::text[])`,
    [patients.map((p) => String(p.id))],
  );
  const signedIn = new Set(sessions.map((row) => row.patient_ref));

  const data = new Map(patients.map((p) => [String(p.id), []]));
  const ownerOfAppointment = new Map();
  const ownerOfVisit = new Map();
  for (const item of await rowsLinked(client, links.patient, [...data.keys()])) {
    data.get(item.owner).push(item);
    if (item.tbl === "appointments") ownerOfAppointment.set(String(item.row.id), item.owner);
    if (item.tbl === "giniflow_visits") ownerOfVisit.set(String(item.row.id), item.owner);
  }
  for (const [columns, owners] of [
    [links.appointment, ownerOfAppointment],
    [links.visit, ownerOfVisit],
  ])
    for (const item of await rowsLinked(client, columns, [...owners.keys()]))
      data.get(owners.get(item.owner)).push(item);
  for (const [tbl, columns] of [
    ["giniflow_lab_orders", links.order],
    ["documents", links.document],
    ["lab_results", links.result],
  ]) {
    const owners = new Map();
    for (const [owner, items] of data)
      for (const item of items) if (item.tbl === tbl) owners.set(String(item.row.id), owner);
    for (const item of await rowsLinked(client, columns, [...owners.keys()]))
      data.get(owners.get(item.owner)).push(item);
  }

  const kept = [];
  const removable = [];
  for (const patient of patients) {
    const items = data.get(String(patient.id));
    const reasons = new Set();
    for (const { tbl, row } of items) {
      if (!BOOKING_DATA.has(tbl)) reasons.add(`has ${tbl}`);
      if (tbl === "giniflow_visits" && !UNUSED_VISIT.includes(row.current_status))
        reasons.add(`visit ${row.visit_date} is ${row.current_status}`);
      if (
        tbl === "appointments" &&
        row.appointment_date >= clock[0].today &&
        row.booking_status !== "cancelled"
      )
        reasons.add(`upcoming booking ${row.appointment_date}`);
    }
    if (patient.password_hash) reasons.add("app login");
    if (signedIn.has(String(patient.id))) reasons.add("app session");
    if (inApp.has(String(patient.id)) || inApp.has(patient.file_no)) reasons.add("app account");
    if (reasons.size) kept.push({ patient, reasons: [...reasons] });
    else removable.push({ patient, items });
  }

  const ids = removable.map(({ patient }) => patient.id);
  const visits = [...ownerOfVisit].filter(([, owner]) => ids.includes(Number(owner)));
  const bookings = [...ownerOfAppointment].filter(([, owner]) => ids.includes(Number(owner)));
  if (withTests)
    for (const tbl of TEST_DATA)
      await client.query(`DELETE FROM ${tbl} WHERE patient_id = ANY($1::int[])`, [ids]);
  if (withVitals)
    for (const tbl of VITALS_DATA)
      await client.query(`DELETE FROM ${tbl} WHERE patient_id = ANY($1::int[])`, [ids]);
  await client.query(`DELETE FROM giniflow_visits WHERE id = ANY($1::uuid[])`, [
    visits.map(([id]) => id),
  ]);
  for (const tbl of ["call_claim_sessions", "obt_call_assignments"])
    await client.query(`DELETE FROM ${tbl} WHERE patient_id = ANY($1::int[])`, [ids]);
  await client.query(`DELETE FROM appointments WHERE id = ANY($1::int[])`, [
    bookings.map(([id]) => Number(id)),
  ]);
  const { rowCount } = await client.query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
  if (rowCount !== ids.length) throw new Error("the deleted count does not match");
  return { kept, removable, visits: visits.length, bookings: bookings.length };
};

const saveBackup = (removable) => {
  const file = path.join(reportsDir, `deleted-gni-backup-${Date.now()}.json`);
  const rows = removable.map(({ patient, items }) => ({
    patient: Object.fromEntries(
      Object.entries(patient).filter(([field]) => !SECRET_FIELDS.includes(field)),
    ),
    linked: items.map(({ tbl, row }) => ({ tbl, row })),
  }));
  fs.writeFileSync(file, JSON.stringify(rows, null, 2), { mode: 0o600, flag: "wx" });
  return file;
};

const numbers = readNumbers();
const total = { deleted: 0, kept: 0, visits: 0, bookings: 0 };
for (let at = 0; at < numbers.length; at += BATCH) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '5s'");
    const result = await deleteBatch(client, numbers.slice(at, at + BATCH));
    if (apply) {
      const file = result.removable.length ? saveBackup(result.removable) : "none needed";
      await client.query("COMMIT");
      console.log(`batch ${at / BATCH + 1}: ${result.removable.length} deleted, backup ${file}`);
    } else await client.query("ROLLBACK");
    for (const { patient } of result.removable)
      console.log(
        `${apply ? "DELETED" : "WOULD DELETE"} ${patient.file_no} ${patient.name.trim()}`,
      );
    for (const { patient, reasons } of result.kept)
      console.log(`KEPT ${patient.file_no} ${patient.name.trim()}: ${reasons.join(", ")}`);
    total.deleted += result.removable.length;
    total.kept += result.kept.length;
    total.visits += result.visits;
    total.bookings += result.bookings;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error(`STOPPED, this batch was not saved: ${error.message}`);
    process.exitCode = 1;
    break;
  } finally {
    client.release();
  }
  await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
}
console.log(`${apply ? "DONE" : "DRY RUN, rolled back"}: ${JSON.stringify(total)}`);
await pool.end();

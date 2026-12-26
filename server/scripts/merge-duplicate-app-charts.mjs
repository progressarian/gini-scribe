import "../loadEnv.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pool from "../config/db.js";
import { discardDraft } from "../services/billing/bills.js";
import { getGenieDb } from "../services/genieImport.js";
import { isSameNamedPerson } from "../services/healthray/db.js";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const nameAndDobConfirmed = args.includes("--name-and-dob-confirmed");
const pairs = args.filter((arg) => !arg.startsWith("--")).map((arg) => arg.split("="));
if (!pairs.length || pairs.some((pair) => pair.length !== 2)) {
  console.error(
    "Usage: node scripts/merge-duplicate-app-charts.mjs <duplicate>=<main> [more pairs, each side a file number or #patient-id] [--name-and-dob-confirmed] [--phone-confirmed] [--drop-gni-phone] [--drop-repeats] [--use-duplicate-address] [--keep-app-login] [--delete-unused-same-day-visits] [--apply]",
  );
  process.exit(1);
}

const phoneConfirmed = args.includes("--phone-confirmed");
const dropGniPhone = args.includes("--drop-gni-phone");
const dropRepeats = args.includes("--drop-repeats");
const useDuplicateAddress = args.includes("--use-duplicate-address");
const keepAppLogin = args.includes("--keep-app-login");
const deleteUnusedVisits = args.includes("--delete-unused-same-day-visits");
const MOVABLE = new Set([
  "diagnoses.patient_id",
  "appointments.patient_id",
  "giniflow_visits.patient_id",
  "giniflow_test_cancellations.patient_id",
  "obt_call_assignments.patient_id",
  "documents.patient_id",
  "call_claim_sessions.patient_id",
  "patient_messages.patient_id",
  "crm.patient_referral_sources.patient_id",
]);
const KEPT_AS_WRITTEN = new Set(["patient_access_log.patient_id"]);
const VISIT_HISTORY = new Set([
  "giniflow_visit_events",
  "giniflow_visit_steps",
  "giniflow_test_cancellations",
]);
const UNUSED_VISIT = ["no_show", "abandoned"];
const SECRET_FIELDS = ["password_hash", "otp_code", "verification_token"];
const LOGIN_FIELDS = [
  ...SECRET_FIELDS,
  "otp_expires_at",
  "otp_last_sent_at",
  "verification_token_expires_at",
];
const CARRIED_FIELDS = [
  "blood_group",
  "dob",
  "sex",
  "address",
  "email",
  "age",
  "aadhaar",
  "id_doc_id",
];
const reportsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../reports");
const last10 = (value) =>
  String(value ?? "")
    .replace(/\D/g, "")
    .slice(-10);

const isChart = (chart, ref) => chart.file_no === ref || `#${chart.id}` === ref;

const linkedColumns = async (client) => {
  const { rows } = await client.query(
    `SELECT DISTINCT k.conrelid::regclass::text AS tbl, a.attname AS col
       FROM pg_constraint k
       JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
      WHERE k.contype = 'f' AND k.confrelid = 'public.patients'::regclass
      UNION
     SELECT c.table_name, c.column_name
       FROM information_schema.columns c
       JOIN information_schema.tables t
         ON t.table_schema = c.table_schema AND t.table_name = c.table_name
        AND t.table_type = 'BASE TABLE'
      WHERE c.table_schema = 'public' AND c.column_name = 'patient_id'
        AND c.data_type IN ('integer', 'bigint')`,
  );
  return rows;
};

const linkedRows = async (client, patientId) => {
  const columns = (await linkedColumns(client)).filter(
    ({ tbl, col }) => !KEPT_AS_WRITTEN.has(`${tbl}.${col}`),
  );
  const { rows: found } = await client.query(
    columns
      .map(
        ({ tbl, col }, index) =>
          `SELECT ${index} AS at WHERE EXISTS (SELECT 1 FROM ${tbl} WHERE ${col} = $1)`,
      )
      .join(" UNION ALL "),
    [patientId],
  );
  const linked = {};
  for (const { at } of found) {
    const { tbl, col } = columns[at];
    if (!MOVABLE.has(`${tbl}.${col}`)) throw new Error(`rows found in ${tbl}.${col}`);
    linked[tbl] = (await client.query(`SELECT * FROM ${tbl} WHERE ${col} = $1`, [patientId])).rows;
  }
  return linked;
};

const assertSamePerson = (dup, keep, gni, uhid) => {
  if (!dup || !keep) throw new Error(`${gni} or ${uhid} was not found`);
  if (dup.id === keep.id) throw new Error("both sides are the same chart");
  if (dup.health_id && !/^GNI-/.test(dup.file_no ?? ""))
    throw new Error("the duplicate is a HealthRay chart");
  const sexes = [dup.sex, keep.sex].filter((sex) => sex && sex !== "Other");
  if (sexes.length === 2 && sexes[0] !== sexes[1]) throw new Error("sex differs");
  if (!nameAndDobConfirmed && !isSameNamedPerson(dup, keep.name, keep.sex))
    throw new Error("names differ");
  if (last10(dup.phone).length !== 10 && !(dup.dob && dup.dob === keep.dob))
    throw new Error("the duplicate has no valid phone and no matching birth date");
  const dupPhones = [dup.phone, ...(dup.alt_phone ?? [])].map(last10);
  if (!phoneConfirmed && !dupPhones.includes(last10(keep.phone)))
    throw new Error("phone numbers differ");
  if (!nameAndDobConfirmed && dup.dob && dup.dob !== keep.dob)
    throw new Error("birth dates differ");
  const loginCanMove = keepAppLogin && !keep.password_hash;
  if (dup.password_hash && dup.password_hash !== keep.password_hash && !loginCanMove)
    throw new Error("the main chart has a different app password");
};

const visitHistory = async (client, visitId) => {
  const { rows: columns } = await client.query(
    `SELECT DISTINCT k.conrelid::regclass::text AS tbl, a.attname AS col
       FROM pg_constraint k
       JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
      WHERE k.contype = 'f' AND k.confrelid = 'public.giniflow_visits'::regclass`,
  );
  const history = {};
  for (const { tbl, col } of columns) {
    const { rows } = await client.query(`SELECT * FROM ${tbl} WHERE ${col} = $1`, [visitId]);
    if (!rows.length) continue;
    if (!VISIT_HISTORY.has(tbl)) throw new Error(`the GNI visit has rows in ${tbl}.${col}`);
    history[tbl] = rows;
  }
  return history;
};

const mergeVisits = async (client, dup, keep) => {
  const { rows: visits } = await client.query(
    `SELECT v.id, v.visit_date::text AS day, v.current_status, m.id AS main_id,
            m.current_status AS main_status
       FROM giniflow_visits v
       LEFT JOIN giniflow_visits m ON m.patient_id = $2 AND m.visit_date = v.visit_date
      WHERE v.patient_id = $1`,
    [dup.id, keep.id],
  );
  const notes = [];
  const histories = {};
  for (const visit of visits) {
    if (!visit.main_id) {
      await client.query(`UPDATE giniflow_visits SET patient_id = $2 WHERE id = $1`, [
        visit.id,
        keep.id,
      ]);
      await client.query(
        `UPDATE giniflow_test_cancellations SET patient_id = $2 WHERE visit_id = $1`,
        [visit.id, keep.id],
      );
      notes.push(`visit ${visit.day} (${visit.current_status}) moved`);
      continue;
    }
    if (!deleteUnusedVisits) throw new Error(`both charts have a visit on ${visit.day}`);
    if (
      !UNUSED_VISIT.includes(visit.current_status) ||
      !["exited", ...UNUSED_VISIT].includes(visit.main_status)
    )
      throw new Error(`the ${visit.day} visit is not an unused duplicate`);
    histories[visit.id] = await visitHistory(client, visit.id);
    const cancelled = await client.query(
      `UPDATE giniflow_test_cancellations SET patient_id = $2, visit_id = $3 WHERE visit_id = $1`,
      [visit.id, keep.id, visit.main_id],
    );
    await client.query(`DELETE FROM giniflow_visits WHERE id = $1`, [visit.id]);
    notes.push(
      `visit ${visit.day} (${visit.current_status}) deleted, ${cancelled.rowCount} cancelled test(s) kept`,
    );
  }
  return { notes, histories };
};

const moveBookings = async (client, dup, keep) => {
  const { rows } = await client.query(
    `WITH old AS (
       SELECT id, file_no FROM appointments WHERE patient_id = $1
     ), moved AS (
       UPDATE appointments a
          SET patient_id = $2, file_no = $3, patient_name = $4, updated_at = NOW()
         FROM old WHERE a.id = old.id
       RETURNING a.id, old.file_no AS old_no
     ), logged AS (
       INSERT INTO appointment_change_log
         (appointment_id, field, field_label, old_value, new_value, changed_by)
       SELECT id, 'file_no', 'UHID', old_no, $3, 'Duplicate chart merge' FROM moved
     )
     SELECT id FROM moved`,
    [dup.id, keep.id, keep.file_no, keep.name],
  );
  return rows.length;
};

const keepOtherPhones = async (client, dup, keep) => {
  const known = [keep.phone, ...(keep.alt_phone ?? [])].map(last10);
  const extra = [dup.phone, ...(dup.alt_phone ?? [])].filter(
    (phone) => last10(phone).length === 10 && !known.includes(last10(phone)),
  );
  if (!extra.length) return 0;
  await client.query(
    `UPDATE patients SET alt_phone = COALESCE(alt_phone, '{}') || $2::text[], updated_at = NOW()
      WHERE id = $1`,
    [keep.id, extra],
  );
  return extra.length;
};

const discardEmptyDrafts = async (client, dup) => {
  const { rows } = await client.query(
    `SELECT b.* FROM bills b
      WHERE b.patient_id = $1 AND b.status = 'draft' AND b.saved_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM bill_lines l WHERE l.bill_id = b.id)`,
    [dup.id],
  );
  for (const bill of rows) await discardDraft(bill.id, { actorId: null }, client);
  return rows;
};

const dropRepeatedBookings = async (client, dup, keep) => {
  const { rows } = await client.query(
    `SELECT d.id, k.id AS main_id
       FROM appointments d
       JOIN appointments k ON k.patient_id = $2 AND k.appointment_date IS NULL
      WHERE d.patient_id = $1 AND d.appointment_date IS NULL AND d.status = 'lead'
        AND d.booking_status IS NULL AND d.preferred_date IS NULL AND d.doctor_name IS NULL
        AND COALESCE(d.notes, '') = ''
      UNION ALL
     SELECT d.id, k.id
       FROM appointments d
       JOIN appointments k ON k.patient_id = $2 AND k.appointment_date = d.appointment_date
        AND k.time_slot IS NOT DISTINCT FROM d.time_slot
        AND k.doctor_name IS NOT DISTINCT FROM d.doctor_name
        AND k.status = d.status AND k.booking_status = d.booking_status
        AND k.condition IS NOT DISTINCT FROM d.condition
        AND COALESCE(k.notes, '') = COALESCE(d.notes, '')
      WHERE d.patient_id = $1 AND d.booking_status = 'cancelled'`,
    [dup.id, keep.id],
  );
  for (const lead of rows) {
    for (const tbl of ["call_claim_sessions", "appointment_change_log"])
      await client.query(`UPDATE ${tbl} SET appointment_id = $2 WHERE appointment_id = $1`, [
        lead.id,
        lead.main_id,
      ]);
    const { rows: columns } = await client.query(
      `SELECT DISTINCT k.conrelid::regclass::text AS tbl, a.attname AS col
         FROM pg_constraint k
         JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
        WHERE k.contype = 'f' AND k.confrelid = 'public.appointments'::regclass`,
    );
    for (const { tbl, col } of columns) {
      const { rows: used } = await client.query(`SELECT 1 FROM ${tbl} WHERE ${col} = $1 LIMIT 1`, [
        lead.id,
      ]);
      if (used.length) throw new Error(`the repeated booking is used in ${tbl}`);
    }
    await client.query(`DELETE FROM appointments WHERE id = $1`, [lead.id]);
  }
  return rows.length;
};

const dropRepeatedRows = async (client, dup, keep) => {
  const calls = await client.query(
    `DELETE FROM obt_call_assignments d USING obt_call_assignments k
      WHERE d.patient_id = $1 AND k.patient_id = $2 AND k.work_date = d.work_date
        AND k.assigned_to_id = d.assigned_to_id`,
    [dup.id, keep.id],
  );
  const referrals = await client.query(
    `DELETE FROM crm.patient_referral_sources d USING crm.patient_referral_sources k
      WHERE d.patient_id = $1 AND k.patient_id = $2 AND k.answer_type = d.answer_type
        AND k.doctor_id IS NOT DISTINCT FROM d.doctor_id
        AND k.free_text IS NOT DISTINCT FROM d.free_text`,
    [dup.id, keep.id],
  );
  const leads = await dropRepeatedBookings(client, dup, keep);
  return { calls: calls.rowCount, referrals: referrals.rowCount, leads };
};

const moveAppLogin = async (client, dup, keep) => {
  await client.query(
    `UPDATE patients
        SET phone = $2::text, password_hash = $3, updated_at = NOW(),
            alt_phone = array_append(array_remove(COALESCE(alt_phone, '{}'), $2::text), $4::text)
      WHERE id = $1`,
    [keep.id, dup.phone, dup.password_hash, keep.phone],
  );
};

const repointAppAccounts = async ({ patient, keptPatientId, appAccounts }) => {
  for (const id of appAccounts) {
    const { data, error } = await getGenieDb()
      .from("patients")
      .update({ gini_patient_id: String(keptPatientId) })
      .eq("id", id)
      .eq("gini_patient_id", String(patient.id))
      .select("id");
    if (error || data.length !== 1)
      throw new Error(`merged, but app account ${id} still points to chart ${patient.id}`);
  }
};

const mergePair = async (client, [gni, uhid]) => {
  const { rows: charts } = await client.query(
    `SELECT * FROM patients WHERE file_no = ANY($1) OR '#' || id = ANY($1) ORDER BY id FOR UPDATE`,
    [[gni, uhid]],
  );
  const dup = charts.find((chart) => isChart(chart, gni));
  const keep = charts.find((chart) => isChart(chart, uhid));
  assertSamePerson(dup, keep, gni, uhid);

  const { rows: sessions } = await client.query(
    `SELECT 1 FROM auth_sessions WHERE patient_db = 'hospital' AND patient_ref = $1 LIMIT 1`,
    [String(dup.id)],
  );
  if (sessions.length) throw new Error("the duplicate chart has an app session");
  const app = getGenieDb();
  if (!app) throw new Error("the patient app database cannot be checked");
  const { data: appLinks, error: appError } = await app
    .from("patients")
    .select("id")
    .eq("gini_patient_id", String(dup.id));
  if (appError) throw new Error("the patient app database cannot be checked");
  if (appLinks.length && !keepAppLogin)
    throw new Error("a patient app account points to the duplicate chart");

  const drafts = dropRepeats ? await discardEmptyDrafts(client, dup) : [];
  const linked = await linkedRows(client, dup.id);
  const carried = CARRIED_FIELDS.filter(
    (field) => dup[field] && (!keep[field] || (field === "address" && useDuplicateAddress)),
  );
  const lost = Object.keys(dup).filter(
    (field) =>
      dup[field] !== null &&
      dup[field] !== "" &&
      (keep[field] === null || keep[field] === "") &&
      field !== "alt_phone" &&
      !(field === "gini_patient_id" && dup[field] === keep.file_no) &&
      !CARRIED_FIELDS.includes(field) &&
      !LOGIN_FIELDS.includes(field),
  );
  if (lost.length) throw new Error(`${gni} has details the main chart lacks: ${lost.join(", ")}`);

  for (const field of carried) {
    await client.query(`UPDATE patients SET ${field} = $2, updated_at = NOW() WHERE id = $1`, [
      keep.id,
      dup[field],
    ]);
  }
  const extraPhones = dropGniPhone ? 0 : await keepOtherPhones(client, dup, keep);
  if (dropGniPhone && dup.password_hash) throw new Error("the GNI phone has an app login");
  if (carried.includes("aadhaar"))
    await client.query(`UPDATE patients SET id_pending = $2 WHERE id = $1`, [
      keep.id,
      dup.id_pending,
    ]);
  const { notes, histories } = await mergeVisits(client, dup, keep);
  if (keepAppLogin && dup.password_hash && !keep.password_hash) {
    await moveAppLogin(client, dup, keep);
    notes.push("app login moved with its phone as the main phone");
  }
  const repeats = dropRepeats
    ? await dropRepeatedRows(client, dup, keep)
    : { calls: 0, referrals: 0, leads: 0 };
  if (dropRepeats)
    notes.push(
      `repeats removed: ${repeats.calls} call, ${repeats.referrals} referral, ${repeats.leads} repeated booking, ${drafts.length} empty draft`,
    );
  const bookings = await moveBookings(client, dup, keep);
  if (bookings + repeats.leads !== (linked.appointments?.length ?? 0))
    throw new Error("booking count changed");
  notes.push(`${bookings} booking(s) moved`);
  for (const tbl of [
    "documents",
    "call_claim_sessions",
    "patient_messages",
    "crm.patient_referral_sources",
  ]) {
    const { rowCount } = await client.query(
      `UPDATE ${tbl} SET patient_id = $2 WHERE patient_id = $1`,
      [dup.id, keep.id],
    );
    if (rowCount) notes.push(`${rowCount} row(s) in ${tbl} moved`);
  }
  const calls = await client.query(
    `UPDATE obt_call_assignments SET patient_id = $2 WHERE patient_id = $1`,
    [dup.id, keep.id],
  );
  if (calls.rowCount) notes.push(`${calls.rowCount} call assignment(s) moved`);
  if (extraPhones) notes.push(`${extraPhones} phone kept as alternate`);

  const moved = await client.query(`UPDATE diagnoses SET patient_id = $2 WHERE patient_id = $1`, [
    dup.id,
    keep.id,
  ]);
  if (moved.rowCount !== (linked.diagnoses?.length ?? 0))
    throw new Error("diagnosis count changed");
  const left = await linkedRows(client, dup.id);
  if (Object.keys(left).length) throw new Error(`rows left behind in ${Object.keys(left)}`);
  const deleted = await client.query(`DELETE FROM patients WHERE id = $1`, [dup.id]);
  if (deleted.rowCount !== 1) throw new Error("the GNI chart was not deleted");

  const patient = Object.fromEntries(
    Object.entries(dup).filter(([field]) => !SECRET_FIELDS.includes(field)),
  );
  const appAccounts = appLinks.map((link) => link.id);
  if (appAccounts.length) notes.push(`${appAccounts.length} app account(s) to point to ${uhid}`);
  const mainPhones = { phone: keep.phone, alt_phone: keep.alt_phone };
  return {
    gni,
    uhid,
    keptPatientId: keep.id,
    mainPhones,
    patient,
    appAccounts,
    linked,
    drafts,
    histories,
    carried,
    notes,
  };
};

for (const pair of pairs) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '5s'");
    const result = await mergePair(client, pair);
    const labels = (result.linked.diagnoses ?? []).map((row) => row.label).join(", ") || "none";
    if (apply) {
      const file = path.join(
        reportsDir,
        `merge-backup-${result.gni.replace(/[^\w-]/g, "id")}-${Date.now()}.json`,
      );
      fs.writeFileSync(file, JSON.stringify(result, null, 2), { mode: 0o600, flag: "wx" });
      await client.query("COMMIT");
      await repointAppAccounts(result);
      console.log(`MERGED ${pair.join(" -> ")} | diagnoses moved: ${labels} | backup ${file}`);
    } else {
      await client.query("ROLLBACK");
      console.log(`OK (rolled back) ${pair.join(" -> ")} | diagnoses to move: ${labels}`);
    }
    console.log(`  ${result.notes.join("; ")}`);
    console.log(
      `  copied to the main chart: ${result.carried.map((field) => (field === "aadhaar" ? field : `${field} ${result.patient[field]}`)).join(", ") || "nothing"}`,
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error(`STOPPED at ${pair.join(" -> ")}: ${error.message}`);
    process.exitCode = 1;
    if (apply) break;
  } finally {
    client.release();
  }
}
await pool.end();

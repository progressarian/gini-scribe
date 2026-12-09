import "../loadEnv.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pool from "../config/db.js";
import { fetchClinicalNotes } from "../services/healthray/client.js";
import { extractClinicalText } from "../services/healthray/parser.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE = path.resolve(HERE, "../../reports/healthray-empty-notes-checked.json");

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const APPLY = flag("--apply");
const LIMIT = Number(option("--limit", 300));
const PAUSE_MS = Number(option("--pause", 4)) * 1000;
const MIN_SHARE = Number(option("--min-share", 0.2));
const EMPTY_STREAK = Number(option("--empty-streak", 20));
const FROM = option("--from", "2000-01-01");
const TO = option("--to", null);
const ONLY_DOCTOR = option("--doctor", null);
const RECHECK = flag("--recheck");

if (flag("--help")) {
  console.log(`Fill appointments.healthray_clinical_notes that are empty, one HealthRay call per appointment.

  node scripts/backfill-empty-healthray-notes.mjs                 dry run: counts only, no HealthRay calls
  node scripts/backfill-empty-healthray-notes.mjs --apply         fetch + fill (default 300 calls per run)

Options:
  --limit N          max HealthRay calls this run (default 300)
  --pause S          seconds between calls (default 4)
  --from YYYY-MM-DD  oldest appointment date (default all)
  --to YYYY-MM-DD    newest appointment date (default 2 days ago; recent days belong to the live sync)
  --doctor "Name"    only this doctor (name as in appointments.doctor_name)
  --min-share 0.2    skip doctors whose appointments rarely have notes (share of rows with notes)
  --empty-streak 20  stop calling a doctor's month after this many empty answers in a row
  --recheck          ignore the checked list and ask HealthRay again`);
  process.exit(0);
}

for (const [name, value] of [
  ["--from", FROM],
  ["--to", TO],
]) {
  if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    console.error(`${name} needs a day like 2026-10-31`);
    process.exit(1);
  }
}

const loadChecked = () => {
  if (RECHECK || !fs.existsSync(STATE_FILE)) return {};
  return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
};
const checked = loadChecked();
const saveChecked = () => {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(checked));
};

const dbBusy = async () => {
  const { rows } = await pool.query(
    `SELECT count(*) FILTER (WHERE state = 'active')::int AS active,
            count(*) FILTER (WHERE state = 'idle in transaction')::int AS idle_txn,
            COALESCE(max(EXTRACT(EPOCH FROM NOW() - query_start)) FILTER (WHERE state = 'active'), 0)::int AS longest_s
       FROM pg_stat_activity
      WHERE datname = current_database() AND pid <> pg_backend_pid() AND backend_type = 'client backend'`,
  );
  const h = rows[0];
  return h.idle_txn > 3 || h.longest_s > 30 || h.active > 15 ? h : null;
};

const STRIP_DR = `lower(trim(regexp_replace(COALESCE(%s, ''), '^Dr\\.?\\s*', '', 'i')))`;
const stripDr = (col) => STRIP_DR.replace("%s", col);

const CANDIDATES_SQL = `
  WITH resolved AS (
    SELECT a.id, a.healthray_id, a.appointment_date, a.status, a.doctor_name,
           a.healthray_clinical_notes,
           COALESCE(
             (SELECT d.healthray_id FROM doctors d WHERE d.id = a.doctor_id AND d.healthray_id IS NOT NULL),
             (SELECT d.healthray_id FROM doctors d
               WHERE d.healthray_id IS NOT NULL AND ${stripDr("d.name")} = ${stripDr("a.doctor_name")}
               ORDER BY d.id LIMIT 1)
           ) AS hr_doctor_id
      FROM appointments a
     WHERE a.healthray_id IS NOT NULL
  ),
  doctor_share AS (
    SELECT hr_doctor_id,
           avg((LENGTH(trim(COALESCE(healthray_clinical_notes, ''))) > 20)::int)::float AS share
      FROM resolved
     WHERE hr_doctor_id IS NOT NULL
     GROUP BY hr_doctor_id
  )
  SELECT r.id, r.healthray_id::text AS healthray_id, r.appointment_date::text AS appointment_date,
         r.status, r.doctor_name, r.hr_doctor_id::text AS hr_doctor_id,
         COALESCE(s.share, 0) AS doctor_share
    FROM resolved r
    LEFT JOIN doctor_share s ON s.hr_doctor_id = r.hr_doctor_id
   WHERE COALESCE(LENGTH(trim(r.healthray_clinical_notes)), 0) = 0
     AND COALESCE(r.status, '') NOT IN ('cancelled', 'scheduled', 'no_show')
     AND r.appointment_date BETWEEN $1::date
         AND COALESCE($2::date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 2)
     AND ($3::text IS NULL OR ${stripDr("r.doctor_name")} = ${stripDr("$3::text")})
   ORDER BY r.appointment_date DESC, r.id DESC`;

const busy = await dbBusy();
if (busy) {
  console.log(
    `Database looks busy (${busy.active} active, ${busy.idle_txn} idle-in-transaction, longest ${busy.longest_s}s) — try again later.`,
  );
  await pool.end();
  process.exit(2);
}

const { rows: all } = await pool.query(CANDIDATES_SQL, [FROM, TO, ONLY_DOCTOR]);

const summary = new Map();
const tally = (row, bucket) => {
  const key = row.doctor_name || "(no doctor)";
  const entry = summary.get(key) || {
    doctor: key,
    share: Number(row.doctor_share).toFixed(2),
    to_fetch: 0,
    no_hr_doctor: 0,
    rarely_writes_notes: 0,
    already_checked: 0,
  };
  entry[bucket]++;
  summary.set(key, entry);
};

const queue = [];
for (const row of all) {
  if (!row.hr_doctor_id) tally(row, "no_hr_doctor");
  else if (Number(row.doctor_share) < MIN_SHARE) tally(row, "rarely_writes_notes");
  else if (checked[row.healthray_id]) tally(row, "already_checked");
  else {
    tally(row, "to_fetch");
    queue.push(row);
  }
}

console.log(
  `${APPLY ? "APPLY" : "DRY RUN"} — ${all.length} appointments with empty HealthRay notes (${FROM} → ${TO || "2 days ago"})\n`,
);
console.table([...summary.values()].sort((a, b) => b.to_fetch - a.to_fetch));
const willCall = Math.min(queue.length, LIMIT);
console.log(
  `\nWould ask HealthRay for ${queue.length} appointments (1 call each). This run: up to ${willCall} calls, one every ${PAUSE_MS / 1000}s (~${Math.ceil((willCall * PAUSE_MS) / 60000)} min).`,
);

if (!APPLY) {
  console.log("\nNothing fetched. Add --apply to fetch (try --apply --limit 20 first).");
  await pool.end();
  process.exit(0);
}

const monthKey = (row) => `${row.hr_doctor_id}:${row.appointment_date.slice(0, 7)}`;
const emptyStreaks = new Map();
let stoppedEarly = false;
const stats = { calls: 0, filled: 0, empty: 0, errors: 0, skippedMonths: 0 };
let errorStreak = 0;

const fillNotes = (id, text) =>
  pool.query(
    `UPDATE appointments SET healthray_clinical_notes = $2
      WHERE id = $1 AND COALESCE(LENGTH(trim(healthray_clinical_notes)), 0) = 0`,
    [id, text],
  );

for (const row of queue) {
  if (stats.calls >= LIMIT) break;
  const streak = emptyStreaks.get(monthKey(row)) || 0;
  if (streak >= EMPTY_STREAK) {
    if (streak === EMPTY_STREAK) {
      console.log(
        `  ${row.doctor_name} ${row.appointment_date.slice(0, 7)}: ${EMPTY_STREAK} empty answers in a row — skipping the rest of this month`,
      );
      emptyStreaks.set(monthKey(row), streak + 1);
      stats.skippedMonths++;
    }
    continue;
  }

  if (stats.calls > 0) {
    await new Promise((r) => setTimeout(r, PAUSE_MS));
    if (stats.calls % 100 === 0 && (await dbBusy())) {
      console.log("Database got busy — stopping. Run the same command later to continue.");
      stoppedEarly = true;
      break;
    }
  }

  stats.calls++;
  const label = `[${stats.calls}/${willCall}] ${row.appointment_date} ${row.healthray_id} ${row.doctor_name}`;
  let data;
  try {
    data = await fetchClinicalNotes(row.healthray_id, row.hr_doctor_id);
    errorStreak = 0;
  } catch (e) {
    if (e.healthrayBlocked) {
      console.log(`${label}: ${e.message}\nStopping — run again later.`);
      stoppedEarly = true;
      break;
    }
    stats.errors++;
    errorStreak++;
    console.log(`${label}: error — ${e.message}`);
    if (errorStreak >= 3) {
      console.log("Three errors in a row — stopping so HealthRay is not hammered.");
      stoppedEarly = true;
      break;
    }
    continue;
  }

  const text = Array.isArray(data)
    ? Object.values(extractClinicalText(data)).join("\n\n---\n\n")
    : "";

  if (text.trim().length > 20) {
    const { rowCount } = await fillNotes(row.id, text);
    stats.filled += rowCount;
    emptyStreaks.set(monthKey(row), 0);
    checked[row.healthray_id] = "filled";
    console.log(`${label}: filled ${text.length} chars`);
  } else {
    stats.empty++;
    emptyStreaks.set(monthKey(row), streak + 1);
    checked[row.healthray_id] = "empty";
    console.log(`${label}: empty in HealthRay`);
  }
  if (stats.calls % 20 === 0) saveChecked();
}

saveChecked();
console.log(
  `\nDone — ${stats.calls} HealthRay calls: ${stats.filled} filled, ${stats.empty} empty in HealthRay, ${stats.errors} errors, ${stats.skippedMonths} doctor-months skipped.`,
);
console.log(`Checked list: ${STATE_FILE} (rerun continues where this stopped).`);
await pool.end();
process.exit(stoppedEarly ? 3 : 0);

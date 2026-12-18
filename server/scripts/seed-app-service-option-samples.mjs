// Adds sample rows to Settings → Patient app → Booking services so staff have
// something to edit. Every new row is INACTIVE, so no patient sees a sample
// price. X-ray and machine tests link to real billing master items and take
// their price from there; all other prices are placeholders to be corrected.
// Rerun-safe: an option that already exists is skipped, and a price is only
// filled on a row that is still inactive and has none.
//
//   node server/scripts/seed-app-service-option-samples.mjs          (dry run, rolled back)
//   node server/scripts/seed-app-service-option-samples.mjs --apply
import "../loadEnv.js";
import pool from "../config/db.js";
import { createOption } from "../services/patientApp/serviceOptions.js";

const APPLY = process.argv.includes("--apply");

const MASTER = [
  ["xray", "RAD-XRAY-CHEST", "X-ray chest"],
  ["xray", "RAD-X-RAY-KNEE-AP-LAT-VIEW", "X-ray knee"],
  ["xray", "RAD-X-RAY-L-S-SPINE", "X-ray lower back (L-S spine)"],
  ["xray", "RAD-X-RAY-C-SPINE", "X-ray neck (C-spine)"],
  ["xray", "RAD-X-RAY-SHOULDER", "X-ray shoulder"],
  ["xray", "RAD-X-RAY-HAND", "X-ray hand"],
  ["xray", "RAD-X-RAY-FOOT", "X-ray foot"],
  ["machine", "MAC-ABI", "ABI (leg blood flow test)"],
  ["machine", "MAC-VPT", "VPT (nerve test)"],
  ["machine", "MAC-FUNDUS", "Fundus (eye photo)"],
  ["machine", "MAC-PKG-ABI-VPT-FUNDUS", "ABI + VPT + Fundus package"],
  ["machine", "MAC-ECG", "ECG"],
  ["machine", "MAC-TMT", "TMT (treadmill test)"],
];

const TYPED = [
  { service_id: "mri", name: "MRI brain" },
  { service_id: "mri", name: "MRI lower back (L-S spine)" },
  { service_id: "mri", name: "MRI neck (C-spine)" },
  { service_id: "mri", name: "MRI knee" },
  { service_id: "ct", name: "CT head" },
  { service_id: "ct", name: "CT chest (HRCT)" },
  { service_id: "ct", name: "CT abdomen" },
  { service_id: "physio", name: "5-session package", plan: "package", sessions: 5, price: 2250 },
  { service_id: "physio", name: "10-session package", plan: "package", sessions: 10, price: 4000 },
  {
    service_id: "homecare",
    parent: "Nursing at home",
    name: "Injection package (7 days)",
    plan: "package",
    sessions: 7,
    price: 1800,
  },
  {
    service_id: "homecare",
    parent: "Nursing at home",
    name: "Patient care package (30 days)",
    plan: "package",
    sessions: 30,
    price: 30000,
  },
];

const PRICES = [
  ["physio", null, "Single session", 500],
  ["homecare", "MO at home", "Doctor visit", 1000],
  ["homecare", "Nursing at home", "Injection", 300],
  ["homecare", "Nursing at home", "Patient care", 1200],
];

const db = await pool.connect();
const count = { added: 0, skipped: 0, priced: 0 };
try {
  await db.query("BEGIN");
  const next = new Map();
  const place = async (service, parentId) => {
    const key = `${service}:${parentId ?? ""}`;
    if (!next.has(key)) {
      const { rows } = await db.query(
        `SELECT COALESCE(MAX(sort_order), 0)::int AS n FROM app_service_options
          WHERE service_id = $1 AND parent_id IS NOT DISTINCT FROM $2`,
        [service, parentId],
      );
      next.set(key, rows[0].n);
    }
    next.set(key, next.get(key) + 1);
    return next.get(key);
  };
  const add = async (option) => {
    const parentId = option.parent_id ?? null;
    const { rows } = await db.query(
      `SELECT 1 FROM app_service_options
        WHERE service_id = $1
          AND ((parent_id IS NOT DISTINCT FROM $2 AND lower(name) = lower($3))
               OR service_item_id = $4)`,
      [option.service_id, parentId, option.name, option.service_item_id ?? null],
    );
    if (rows.length) {
      count.skipped += 1;
      return;
    }
    await createOption(
      { ...option, sort_order: await place(option.service_id, parentId), is_active: false },
      null,
      db,
    );
    count.added += 1;
  };

  for (const [service_id, code, name] of MASTER) {
    const { rows } = await db.query(`SELECT id FROM service_items WHERE code = $1 AND is_active`, [
      code,
    ]);
    if (rows.length !== 1) throw new Error(`Billing item ${code}: found ${rows.length}, want 1`);
    await add({ service_id, name, service_item_id: rows[0].id });
  }
  for (const { parent, ...option } of TYPED) {
    if (!parent) {
      await add(option);
      continue;
    }
    const { rows } = await db.query(
      `SELECT id FROM app_service_options
        WHERE service_id = $1 AND name = $2 AND plan = 'group'`,
      [option.service_id, parent],
    );
    if (rows.length !== 1) throw new Error(`Group ${parent}: found ${rows.length}, want 1`);
    await add({ ...option, parent_id: rows[0].id });
  }
  for (const [service, parent, name, price] of PRICES) {
    const { rowCount } = await db.query(
      `UPDATE app_service_options o SET price = $4, updated_at = NOW()
        WHERE o.service_id = $1 AND o.name = $3 AND o.price IS NULL AND NOT o.is_active
          AND o.plan <> 'group'
          AND (SELECT p.name FROM app_service_options p WHERE p.id = o.parent_id)
              IS NOT DISTINCT FROM $2::text`,
      [service, parent, name, price],
    );
    count.priced += rowCount;
  }

  const { rows } = await db.query(
    `SELECT o.service_id AS service, p.name AS "under", o.name, o.plan,
            COALESCE(o.price, i.base_price)::float8 AS price, o.is_active AS active
       FROM app_service_options o
       LEFT JOIN app_service_options p ON p.id = o.parent_id
       LEFT JOIN service_items i ON i.id = o.service_item_id
      ORDER BY o.service_id, COALESCE(p.sort_order, o.sort_order), o.parent_id NULLS FIRST,
               o.sort_order`,
  );
  console.table(rows);
  await db.query(APPLY ? "COMMIT" : "ROLLBACK");
  console.log(APPLY ? "APPLIED" : "DRY RUN (rolled back)", count);
} catch (e) {
  await db.query("ROLLBACK").catch(() => {});
  console.error("FAILED, nothing saved:", e.message);
  process.exitCode = 1;
} finally {
  db.release();
  await pool.end();
}

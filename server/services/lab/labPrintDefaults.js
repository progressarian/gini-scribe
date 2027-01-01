import pool from "../../config/db.js";
import {
  LAYOUT_PRINT_KEYS,
  labPrintSettings,
  normalizeLabPrintSettings,
} from "../../../shared/labReportLayout.js";
import { getLabReportLayout } from "./labReportSettings.js";

const KEY = "lab_print_defaults";

const withoutLayoutKeys = (settings) =>
  Object.fromEntries(
    Object.entries(settings || {}).filter(([key]) => !LAYOUT_PRINT_KEYS.includes(key)),
  );

export async function getPrintDefaults(db = pool, layout = null) {
  const [{ rows }, current] = await Promise.all([
    db.query(`SELECT value FROM app_kv WHERE key = $1`, [KEY]),
    layout ?? getLabReportLayout(db),
  ]);
  return normalizeLabPrintSettings(withoutLayoutKeys(rows[0]?.value), labPrintSettings(current));
}

export async function savePrintDefaults(next, actorId = null, db = pool) {
  const before = await getPrintDefaults(db);
  const after = normalizeLabPrintSettings(withoutLayoutKeys(next), before);
  await db.query(
    `WITH saved AS (
       INSERT INTO app_kv (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
     )
     INSERT INTO audit_log (doctor_id, action, entity_type, details)
     VALUES ($3, 'update_lab_print_defaults', 'settings', $4::jsonb)`,
    [KEY, JSON.stringify(withoutLayoutKeys(after)), actorId, JSON.stringify({ before, after })],
  );
  return after;
}

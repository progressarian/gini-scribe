import pool from "../../config/db.js";
import {
  NOTIFICATION_CATEGORIES,
  pushAllowed,
  pushDefault,
} from "../../../shared/patientNotifications.js";

export async function categoryEnabled(category, db = pool) {
  const { rows } = await db.query(
    `SELECT enabled FROM app_notification_categories WHERE category = $1`,
    [category],
  );
  return rows[0]?.enabled !== false;
}

export async function patientAllowsPush(patientId, category, db = pool) {
  const { rows } = await db.query(
    `SELECT push_enabled FROM patient_notification_prefs WHERE patient_id = $1 AND category = $2`,
    [patientId, category],
  );
  return pushAllowed(category, rows[0]?.push_enabled);
}

export async function listCategories(db = pool) {
  const { rows } = await db.query(
    `SELECT c.category, c.enabled, c.updated_at, d.name AS updated_by_name
       FROM app_notification_categories c
       LEFT JOIN doctors d ON d.id = c.updated_by`,
  );
  const saved = new Map(rows.map((r) => [r.category, r]));
  return NOTIFICATION_CATEGORIES.map(({ value, label, hint }) => ({
    category: value,
    label,
    hint,
    push_default: pushDefault(value),
    enabled: saved.get(value)?.enabled !== false,
    updated_at: saved.get(value)?.updated_at ?? null,
    updated_by_name: saved.get(value)?.updated_by_name ?? null,
  }));
}

export async function setCategory(category, enabled, actorId, db = pool) {
  await db.query(
    `INSERT INTO app_notification_categories (category, enabled, updated_by)
     VALUES ($1, $2, $3)
     ON CONFLICT (category) DO UPDATE
       SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [category, enabled, actorId ?? null],
  );
  return (await listCategories(db)).find((c) => c.category === category);
}

export async function patientPrefs(patientId, db = pool) {
  const [categories, { rows }] = await Promise.all([
    listCategories(db),
    db.query(
      `SELECT category, push_enabled FROM patient_notification_prefs WHERE patient_id = $1`,
      [patientId],
    ),
  ]);
  const chosen = new Map(rows.map((r) => [r.category, r.push_enabled]));
  return {
    items: categories
      .filter((c) => c.enabled)
      .map(({ category }) => ({
        category,
        push_enabled: pushAllowed(category, chosen.get(category)),
      })),
  };
}

export async function setPatientPref(patientId, category, enabled, db = pool) {
  await db.query(
    `INSERT INTO patient_notification_prefs (patient_id, category, push_enabled)
     VALUES ($1, $2, $3)
     ON CONFLICT (patient_id, category) DO UPDATE
       SET push_enabled = EXCLUDED.push_enabled, updated_at = NOW()`,
    [patientId, category, enabled],
  );
  return patientPrefs(patientId, db);
}

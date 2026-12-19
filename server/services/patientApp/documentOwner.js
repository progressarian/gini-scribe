import pool from "../../config/db.js";
import { getGenieDb } from "../genieImport.js";
import { isAppPatientId } from "./access.js";

export async function documentPatientId(rawId) {
  const id = String(rawId ?? "").trim();
  if (/^\d{1,9}$/.test(id)) {
    const { rows } = await pool.query("SELECT patient_id FROM documents WHERE id = $1", [id]);
    return rows[0]?.patient_id ?? null;
  }
  const db = isAppPatientId(id) ? getGenieDb() : null;
  if (!db) return null;
  const { data } = await db
    .from("patient_documents")
    .select("patient_id")
    .eq("id", id)
    .maybeSingle();
  return data?.patient_id ?? null;
}

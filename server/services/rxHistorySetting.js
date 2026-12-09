import pool from "../config/db.js";
import { sqlKey } from "../../shared/directConsult.js";

export async function rxHidesHistory(doctorName, db = pool) {
  if (!String(doctorName || "").trim()) return false;
  const { rows } = await db.query(
    `SELECT EXISTS (
       SELECT 1 FROM doctors d
        WHERE COALESCE((to_jsonb(d)->>'rx_hide_history')::boolean, FALSE)
          AND ${sqlKey("d.name")} = ${sqlKey("$1::text")}
          AND ${sqlKey("$1::text")} <> ''
     ) AS hide`,
    [doctorName],
  );
  return !!rows[0]?.hide;
}

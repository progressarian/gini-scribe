import pool from "../../config/db.js";

const SMBG_TEST = "SMBG";

const NEXT_VISIT_SQL = `
  SELECT COALESCE(cp.next_visit_date::text, s.value->>'date') AS date,
         COALESCE(NULLIF(btrim(cp.next_visit_interval), ''),
                  NULLIF(btrim(s.value->>'interval'), '')) AS timing,
         (COALESCE(cp.smbg, false) OR COALESCE((s.value->>'smbg')::boolean, false)) AS smbg,
         ARRAY(
           SELECT t.test_name
             FROM giniflow_lab_orders o
             JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
            WHERE o.visit_id = v.id AND o.urgency = 'next_visit'
            ORDER BY o.created_at, t.test_name
         ) AS tests
    FROM giniflow_visits v
    LEFT JOIN giniflow_care_plans cp ON cp.visit_id = v.id
    LEFT JOIN LATERAL (
      SELECT ps.value FROM giniflow_plan_suggestions ps
       WHERE ps.visit_id = v.id AND ps.field = 'next_visit' AND ps.status = 'proposed'
       ORDER BY ps.updated_at DESC LIMIT 1
    ) s ON TRUE
   WHERE v.appointment_id = $1
   ORDER BY v.created_at DESC
   LIMIT 1`;

export function withSmbg(tests, smbg) {
  const list = Array.isArray(tests) ? tests : [];
  if (!smbg) return list;
  const named = (t) => String(typeof t === "string" ? t : t?.name || t?.test || "").trim();
  if (list.some((t) => named(t).toUpperCase() === SMBG_TEST)) return list;
  return [...list, { name: SMBG_TEST, urgency: "next_visit" }];
}

export async function appointmentNextVisit(appointmentId, db = pool) {
  if (!appointmentId) return null;
  const { rows } = await db.query(NEXT_VISIT_SQL, [appointmentId]).catch(() => ({ rows: [] }));
  const row = rows[0];
  if (!row) return null;
  const tests = [...new Set((row.tests || []).map((t) => String(t).trim()).filter(Boolean))];
  if (!row.date && !row.timing && !tests.length && !row.smbg) return null;
  return {
    followUp: row.date || row.timing ? { date: row.date, timing: row.timing } : null,
    tests: tests.map((name) => ({ name, urgency: "next_visit" })),
    smbg: !!row.smbg,
  };
}

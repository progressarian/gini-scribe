import pool from "../../config/db.js";
import { visitForAppointment } from "./consultScope.js";

const SMBG_TEST = "SMBG";

export const NEEDS_ADMISSION_SQL = (visit, only = () => "") => `(
  COALESCE((SELECT bool_or(cp.needs_admission) FROM giniflow_care_plans cp
             WHERE cp.visit_id = ${visit}.id${only("cp")}), false)
  OR COALESCE((
    SELECT (ps.value->>'needsAdmission')::boolean FROM giniflow_plan_suggestions ps
     WHERE ps.visit_id = ${visit}.id${only("ps")} AND ps.field = 'next_visit' AND ps.status = 'proposed'
     ORDER BY ps.updated_at DESC LIMIT 1
  ), false)
)`;

const nextVisitSql = ({ only }) => `
  SELECT COALESCE(cp.next_visit_date::text, s.value->>'date') AS date,
         COALESCE(NULLIF(btrim(cp.next_visit_interval), ''),
                  NULLIF(btrim(s.value->>'interval'), '')) AS timing,
         (COALESCE(cp.smbg, false) OR COALESCE((s.value->>'smbg')::boolean, false)) AS smbg,
         COALESCE(NULLIF(btrim(cp.monitoring_note), ''),
                  NULLIF(btrim(s.value->>'monitoringNote'), '')) AS monitoring_note,
         ${NEEDS_ADMISSION_SQL("v", only)} AS needs_admission,
         COALESCE(cp.lab_at_gini, (s.value->>'labAtGini')::boolean) AS lab_at_gini,
         COALESCE(cp.lab_test_date::text, NULLIF(s.value->>'labTestDate', '')) AS lab_test_date,
         CASE WHEN cp.online_consult_date IS NOT NULL THEN cp.online_consult_date::text
              ELSE NULLIF(s.value->>'onlineConsultDate', '') END AS online_consult_date,
         CASE WHEN cp.online_consult_date IS NOT NULL THEN NULLIF(btrim(cp.online_consult_note), '')
              ELSE NULLIF(btrim(s.value->>'onlineConsultNote'), '') END AS online_consult_note,
         ARRAY(
           SELECT t.test_name
             FROM giniflow_lab_orders o
             JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
            WHERE o.visit_id = v.id AND o.urgency = 'next_visit'
            ORDER BY o.created_at, t.test_name
         ) AS tests
    FROM giniflow_visits v
    LEFT JOIN giniflow_care_plans cp ON cp.visit_id = v.id${only("cp")}
    LEFT JOIN LATERAL (
      SELECT ps.value FROM giniflow_plan_suggestions ps
       WHERE ps.visit_id = v.id${only("ps")} AND ps.field = 'next_visit' AND ps.status = 'proposed'
       ORDER BY ps.updated_at DESC LIMIT 1
    ) s ON TRUE
   WHERE v.id = $1
   LIMIT 1`;

export function withSmbg(tests, smbg) {
  const list = Array.isArray(tests) ? tests : [];
  if (!smbg) return list;
  const named = (t) => String(typeof t === "string" ? t : t?.name || t?.test || "").trim();
  if (list.some((t) => named(t).toUpperCase() === SMBG_TEST)) return list;
  return [...list, { name: SMBG_TEST, urgency: "next_visit" }];
}

export async function appointmentNextVisit(appointmentId, db = pool) {
  const visit = await visitForAppointment(db, appointmentId);
  if (!visit) return null;
  const { rows } = await db
    .query(nextVisitSql(visit.key), [visit.visitId])
    .catch(() => ({ rows: [] }));
  const row = rows[0];
  if (!row) return null;
  const tests = [...new Set((row.tests || []).map((t) => String(t).trim()).filter(Boolean))];
  if (
    !row.date &&
    !row.timing &&
    !tests.length &&
    !row.smbg &&
    !row.monitoring_note &&
    !row.needs_admission &&
    row.lab_at_gini == null &&
    !row.online_consult_date
  )
    return null;
  return {
    followUp: row.date || row.timing ? { date: row.date, timing: row.timing } : null,
    tests: tests.map((name) => ({ name, urgency: "next_visit" })),
    smbg: !!row.smbg,
    monitoringNote: (row.smbg && row.monitoring_note) || null,
    needsAdmission: !!row.needs_admission,
    labAtGini: row.lab_at_gini ?? null,
    labTestDate: row.lab_at_gini ? row.lab_test_date || null : null,
    onlineConsult: row.online_consult_date
      ? { date: row.online_consult_date, note: row.online_consult_note || null }
      : null,
  };
}

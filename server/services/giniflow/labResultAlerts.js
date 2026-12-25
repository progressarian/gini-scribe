import { cronPool } from "../../config/db.js";
import { CAPABILITIES, hasCapability } from "../../../shared/permissions.js";
import { raiseNotification, resolveNotificationsLike } from "../notifications.js";
import { LAB_RESULT_FOLLOW_UP_DAYS, TESTS_OPTIONAL_SQL } from "./testsHold.js";
import { IST_TODAY } from "./statusEngine.js";

export const LAB_RESULT_ALERT_KIND = "lab_result_ready";
const KEY_PREFIX = `${LAB_RESULT_ALERT_KIND}:`;
const TESTS_SHOWN = 4;

const NEW_RESULTS_SQL = `
  WITH reviewed AS (
    SELECT v.id, v.patient_id, v.visit_date::text AS visit_date, v.appointment_id,
           v.assigned_doctor_id, v.assigned_sd_id,
           p.name, p.file_no,
           f.actor_id AS finalized_by,
           GREATEST(f.at, (to_jsonb(v)->>'amended_at')::timestamptz) AS reviewed_at
      FROM giniflow_visits v
      JOIN patients p ON p.id = v.patient_id
      CROSS JOIN LATERAL (
        SELECT fe.occurred_at AS at, fe.actor_id FROM giniflow_visit_events fe
         WHERE fe.visit_id = v.id AND fe.meta->>'source' = 'consult_finalize'
           AND fe.meta ? 'consultation_id'
         ORDER BY fe.occurred_at DESC LIMIT 1
      ) f
     WHERE v.visit_date >= ${IST_TODAY} - ${LAB_RESULT_FOLLOW_UP_DAYS}
       AND v.current_status NOT IN ('no_show', 'cancelled')
       AND NOT COALESCE(p.is_blocked, FALSE)
  ),
  with_results AS MATERIALIZED (
    SELECT rv.*, res.tests, res.critical
      FROM reviewed rv
      CROSS JOIN LATERAL (
        SELECT array_agg(DISTINCT x.test_name ORDER BY x.test_name) AS tests,
               bool_or(x.critical) AS critical
          FROM (
            SELECT COALESCE(t.test_name, initcap(o.kind) || ' test') AS test_name, FALSE AS critical
              FROM giniflow_lab_orders o
              LEFT JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
             WHERE o.visit_id = rv.id
               AND EXISTS (SELECT 1 FROM giniflow_lab_order_events e
                            WHERE e.lab_order_id = o.id AND e.track = 'sample'
                              AND e.status IN ('uploaded', 'reported')
                              AND e.occurred_at > rv.reviewed_at)
            UNION ALL
            SELECT r.test_name, COALESCE(r.is_critical, FALSE)
              FROM lab_results r
             WHERE r.patient_id = rv.patient_id
               AND r.created_at > rv.reviewed_at
               AND (r.lab_order_id IN (SELECT o.id FROM giniflow_lab_orders o WHERE o.visit_id = rv.id)
                    OR EXISTS (SELECT 1 FROM lab_cases lc
                                WHERE lc.case_no = r.lab_case_no
                                  AND lc.case_date = rv.visit_date::date))
          ) x
         WHERE x.test_name IS NOT NULL
      ) res
     WHERE res.tests IS NOT NULL
  )
  SELECT v.id, v.patient_id, v.visit_date, v.assigned_doctor_id, v.assigned_sd_id,
         v.name, v.file_no, v.finalized_by, v.reviewed_at, v.tests, v.critical
    FROM with_results v
   WHERE ${TESTS_OPTIONAL_SQL("v")}`;

const testList = (tests) =>
  tests.length > TESTS_SHOWN
    ? `${tests.slice(0, TESTS_SHOWN).join(", ")} +${tests.length - TESTS_SHOWN} more`
    : tests.join(", ");

const visitDay = (isoDate) =>
  new Date(`${isoDate}T00:00:00+05:30`).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    timeZone: "Asia/Kolkata",
  });

const linkFor = (doctor, visitId) =>
  hasCapability(doctor, CAPABILITIES.GINIFLOW_STATION_DOCTOR)
    ? `/giniflow/station/doctor/${visitId}`
    : "/giniflow/station/mo";

export const recipientsOf = (row) => [
  ...new Set([row.assigned_doctor_id, row.assigned_sd_id, row.finalized_by].filter(Boolean)),
];

export const alertFor = (row) => ({
  kind: LAB_RESULT_ALERT_KIND,
  severity: row.critical ? "critical" : "warning",
  title: `Lab results in · ${row.name}${row.file_no ? ` (${row.file_no})` : ""}`,
  body:
    `${testList(row.tests)} reported after the prescription of ${visitDay(row.visit_date)}. ` +
    `${row.critical ? "Includes a critical value. " : ""}Review and update the prescription if needed.`,
  entityType: "giniflow_visit",
  entityId: row.id,
});

export async function raiseLabResultAlerts(db = cronPool) {
  const { rows } = await db.query(NEW_RESULTS_SQL);
  const doctorIds = [...new Set(rows.flatMap(recipientsOf))];
  const { rows: doctors } = doctorIds.length
    ? await db.query(
        `SELECT id, role FROM doctors WHERE id = ANY($1::int[]) AND is_active = TRUE`,
        [doctorIds],
      )
    : { rows: [] };
  const byId = new Map(doctors.map((d) => [d.id, d]));

  const keep = [];
  for (const row of rows) {
    const alert = alertFor(row);
    for (const doctorId of recipientsOf(row)) {
      const doctor = byId.get(doctorId);
      if (!doctor) continue;
      const dedupeKey = `${KEY_PREFIX}${row.id}:${doctorId}`;
      keep.push(dedupeKey);
      await raiseNotification(db, {
        ...alert,
        doctorId,
        link: linkFor(doctor, row.id),
        dedupeKey,
      });
    }
  }
  const resolved = await resolveNotificationsLike(db, KEY_PREFIX, keep);
  return { visits: rows.length, raised: keep.length, resolved };
}

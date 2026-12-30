import { CASE_NOT_CANCELLED_SQL } from "../giniflow/testsHold.js";
import { writeAudit } from "./audit.js";
import { auditFields } from "./common.js";
import { columnReady } from "../slots/readiness.js";
import { MASTER_ENTITIES } from "./masterCache.js";

const VISIT_CTE = `
  v AS (
    SELECT gv.*, p.file_no AS patient_file_no
      FROM giniflow_visits gv JOIN patients p ON p.id = gv.patient_id
     WHERE gv.id = $1)`;

const KEY_EXPRESSION = `
  md5(concat_ws('|',
    (SELECT md5((to_jsonb(v) - 'updated_at')::text) FROM v),
    (SELECT md5((to_jsonb(a) - 'updated_at')::text) FROM appointments a, v WHERE a.id = v.appointment_id),
    (SELECT md5(string_agg(to_jsonb(c)::text, ',' ORDER BY c.id))
       FROM consultations c, v WHERE c.patient_id = v.patient_id AND c.visit_date = v.visit_date),
    (SELECT md5(g.status || COALESCE(g.items::text, ''))
       FROM giniflow_patient_bills g, v WHERE g.patient_id = v.patient_id AND g.bill_date = v.visit_date),
    (SELECT md5(string_agg((to_jsonb(o) - 'updated_at')::text, ',' ORDER BY o.id))
       FROM giniflow_lab_orders o WHERE o.visit_id = $1),
    (SELECT md5(string_agg(to_jsonb(t)::text, ',' ORDER BY t.id))
       FROM giniflow_lab_order_tests t JOIN giniflow_lab_orders o ON o.id = t.lab_order_id
      WHERE o.visit_id = $1),
    (SELECT count(*) || ':' || COALESCE(max(e.occurred_at)::text, '')
       FROM giniflow_lab_order_events e JOIN giniflow_lab_orders o ON o.id = e.lab_order_id
      WHERE o.visit_id = $1),
    (SELECT md5(string_agg(lc.case_no || ':' || COALESCE(lc.test_names::text, '')
                           || ':' || COALESCE(lc.case_status, '')
                           || ':' || (${CASE_NOT_CANCELLED_SQL("lc")})::text, ',' ORDER BY lc.case_no))
       FROM lab_cases lc, v
      WHERE lc.appointment_id = v.appointment_id
         OR (lc.case_date = v.visit_date
             AND (lc.patient_id = v.patient_id
                  OR (lc.patient_id IS NULL
                      AND lc.raw_list_json->'patient'->>'healthray_uid' = v.patient_file_no)))),
    (SELECT md5(string_agg((to_jsonb(l) - 'updated_at')::text, ',' ORDER BY l.id))
       FROM bill_lines l WHERE l.visit_id = $1),
    (SELECT md5(string_agg(b.id || ':' || b.status || ':' || b.version, ',' ORDER BY b.id))
       FROM bills b WHERE b.visit_id = $1 AND b.status <> 'draft'),
    (SELECT md5(string_agg(cc.id || ':' || cc.status, ',' ORDER BY cc.id))
       FROM consultant_changes cc WHERE cc.visit_id = $1),
    (SELECT max(ba.at)::text FROM billing_audit ba WHERE ba.entity = ANY($2::text[])),
    (now() AT TIME ZONE 'Asia/Kolkata')::date::text,
    (SELECT md5(ROW(p.dob, p.age, p.sex, p.scheme_code, p.scheme_ref)::text)
       FROM patients p, v WHERE p.id = v.patient_id),
    (SELECT md5(string_agg(ROW(s.step_order, s.step_catalog_id, s.chain_status, s.status,
                               s.assigned_staff_id)::text, ',' ORDER BY s.id))
       FROM giniflow_visit_steps s WHERE s.visit_id = $1),
    (SELECT count(*) || ':' || COALESCE(max(pa.appointment_date)::text, '')
       FROM appointments pa, v
      WHERE pa.patient_id = v.patient_id AND pa.status = 'completed'
        AND pa.appointment_date < v.visit_date),
    (SELECT md5(string_agg(ROW(d.id, d.is_active, d.is_chief, d.chief_step, d.role,
                               lower(btrim(d.name)))::text, ',' ORDER BY d.id))
       FROM doctors d),
    (SELECT count(*) || ':' || COALESCE(max(tc.updated_at)::text, '') FROM giniflow_test_catalog tc),
    (SELECT count(*) || ':' || COALESCE(max(h.created_at)::text, '') FROM clinic_holidays h),
    (SELECT md5(string_agg(ROW(vt.id, vt.for_followup)::text, ',' ORDER BY vt.id))
       FROM flow_visit_types vt)
  ))`;

const STATE_SQL = `
  WITH ${VISIT_CTE},
  draft AS (
    SELECT version, autofill_key
      FROM bills
     WHERE visit_id = $1 AND status = 'draft' AND bill_type = 'invoice')
  SELECT draft.version,
         CASE WHEN draft.autofill_key IS NOT NULL
              THEN draft.autofill_key = ${KEY_EXPRESSION} END AS current
    FROM draft`;

const VERSION_SQL = `
  SELECT version FROM bills WHERE visit_id = $1 AND status = 'draft' AND bill_type = 'invoice'`;

const REMEMBER_SQL = `
  WITH ${VISIT_CTE}
  UPDATE bills SET autofill_key = ${KEY_EXPRESSION}, autofilled_at = NOW()
   WHERE id = $3 RETURNING autofill_key`;

const autofillReady = columnReady("bills", "autofilled_at");

async function untilMigrated(client, text, params) {
  if (!(await autofillReady(client))) return null;
  return client.query(text, params);
}

export async function autofillState(client, visitId) {
  const migrated = await autofillReady(client);
  const { rows } = await client.query(
    migrated ? STATE_SQL : VERSION_SQL,
    migrated ? [visitId, MASTER_ENTITIES] : [visitId],
  );
  return { current: rows[0]?.current === true, version: rows[0]?.version ?? null };
}

export async function rememberAutofill(client, billId, visitId, ctx) {
  const saved = await untilMigrated(client, REMEMBER_SQL, [visitId, MASTER_ENTITIES, billId]);
  if (!saved?.rows.length) return;
  const key = saved.rows[0].autofill_key;
  await writeAudit(client, {
    entity: "bills",
    entityId: billId,
    action: "update",
    after: { autofill_key: key, reason: "Bill filled from the visit when opened at the counter" },
    ...auditFields(ctx),
  });
}

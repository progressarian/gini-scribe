import pool from "../../config/db.js";
import { LAB_ONLY_DOCTOR } from "../../../shared/labOnly.js";
import { canBecomeLabOnlySql, labOnlyPredicate } from "../giniflow/labOnlyVisits.js";
import { httpError } from "./transaction.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LAB_ONLY = `'${LAB_ONLY_DOCTOR.replace(/'/g, "''")}'`;

export const HOSPITAL_ADMIN_ID_SQL = `(SELECT ha.id FROM doctors ha
  WHERE lower(btrim(ha.name)) = lower(${LAB_ONLY})
  ORDER BY ha.is_active IS NOT FALSE DESC, ha.id LIMIT 1)`;

export const TESTS_ONLY_CONSULTANT_SQL = (a = "a") =>
  `(CASE WHEN lower(btrim(${a}.doctor_name)) = lower(${LAB_ONLY}) THEN ${HOSPITAL_ADMIN_ID_SQL} END)`;

const BOOKED_WITH_SQL = (v, d) => `EXISTS (
  SELECT 1 FROM appointments ba
   WHERE ba.patient_id = ${v}.patient_id AND ba.appointment_date = ${v}.visit_date
     AND (ba.status IS NULL OR ba.status NOT IN ('cancelled', 'no_show'))
     AND (ba.doctor_id = ${d}.id
          OR (${d}.role = 'consultant' AND lower(btrim(${d}.name)) = lower(btrim(ba.doctor_name)))))`;

export const BOOKED_CHIEF_SQL = (v) => `(
  SELECT pd.id FROM doctors pd
   WHERE pd.is_chief AND COALESCE(pd.is_active, TRUE)
     AND ${BOOKED_WITH_SQL(v, "pd")}
   ORDER BY pd.id LIMIT 1)`;

const BOOKED_CONSULTANT_SQL = (v) => `(
  SELECT od.id FROM doctors od
   WHERE od.role = 'consultant' AND COALESCE(od.is_active, TRUE)
     AND lower(btrim(od.name)) <> lower(${LAB_ONLY}) AND ${BOOKED_WITH_SQL(v, "od")}
   ORDER BY od.id LIMIT 1)`;

const NOT_LAB = (id) => `NULLIF(${id}, ${HOSPITAL_ADMIN_ID_SQL})`;

export const BILL_CONSULTANT_SQL = (b = "b") => `COALESCE(
  ${b}.consultant_id,
  (SELECT ob.consultant_id FROM bills ob WHERE ob.id = ${b}.original_bill_id),
  (SELECT cl.doctor_id FROM bill_lines cl
     JOIN service_items ci ON ci.id = cl.service_item_id
    WHERE cl.bill_id = COALESCE(${b}.original_bill_id, ${b}.id)
      AND cl.is_live AND ci.kind = 'consultation' AND cl.doctor_id IS NOT NULL
    ORDER BY cl.line_no LIMIT 1),
  (SELECT COALESCE(${BOOKED_CHIEF_SQL("cv")},
                   ${NOT_LAB("cv.assigned_doctor_id")}, ${NOT_LAB("ca.doctor_id")},
                   (SELECT cd.id FROM doctors cd
                     WHERE lower(btrim(cd.name)) = lower(btrim(ca.doctor_name))
                       AND cd.role = 'consultant' AND lower(btrim(cd.name)) <> lower(${LAB_ONLY})
                     ORDER BY cd.is_active IS NOT FALSE DESC, cd.id LIMIT 1),
                   ${BOOKED_CONSULTANT_SQL("cv")})
     FROM giniflow_visits cv
     LEFT JOIN appointments ca ON ca.id = cv.appointment_id
    WHERE cv.id = ${b}.visit_id AND NOT ${labOnlyPredicate("cv", LAB_ONLY)}),
  ${HOSPITAL_ADMIN_ID_SQL})`;

const shapeDoctor = (row) => (row ? { id: row.id, name: row.name } : null);

export async function hospitalAdmin(db = pool) {
  const { rows } = await db.query(
    `SELECT id, name FROM doctors WHERE id = ${HOSPITAL_ADMIN_ID_SQL}`,
  );
  return shapeDoctor(rows[0]);
}

export async function billConsultantOf(db, billId) {
  const { rows } = await db.query(
    `SELECT d.id, d.name, (b.consultant_id IS NOT NULL) AS chosen,
            (d.id = ${HOSPITAL_ADMIN_ID_SQL}) AS tests_only
       FROM bills b
       JOIN doctors d ON d.id = ${BILL_CONSULTANT_SQL("b")}
      WHERE b.id = $1`,
    [billId],
  );
  return rows[0]
    ? { ...shapeDoctor(rows[0]), chosen: rows[0].chosen, tests_only: rows[0].tests_only }
    : null;
}

export async function consultantOptions(billId, db = pool) {
  if (!UUID.test(String(billId || ""))) throw httpError(404, "That bill no longer exists");
  const [{ rows: today }, { rows: visit }, { rows: consultants }, admin] = await Promise.all([
    db.query(
      `SELECT DISTINCT d.id, d.name
       FROM bills b
       JOIN giniflow_visits v ON v.id = b.visit_id
       LEFT JOIN appointments a
              ON a.patient_id = v.patient_id AND a.appointment_date = v.visit_date
             AND a.status NOT IN ('cancelled', 'no_show')
       JOIN doctors d
         ON d.role = 'consultant' AND COALESCE(d.is_active, TRUE)
        AND (d.id = v.assigned_doctor_id OR d.id = a.doctor_id
             OR lower(btrim(d.name)) = lower(btrim(a.doctor_name)))
      WHERE b.id = $1 AND d.id IS DISTINCT FROM ${HOSPITAL_ADMIN_ID_SQL}
      ORDER BY d.name`,
      [billId],
    ),
    db.query(
      `SELECT ${canBecomeLabOnlySql("v", LAB_ONLY)} AS can_become_lab_only
       FROM bills b JOIN giniflow_visits v ON v.id = b.visit_id WHERE b.id = $1`,
      [billId],
    ),
    db.query(
      `SELECT id, name FROM doctors
      WHERE role = 'consultant' AND COALESCE(is_active, TRUE)
        AND id IS DISTINCT FROM ${HOSPITAL_ADMIN_ID_SQL}
      ORDER BY name`,
    ),
    hospitalAdmin(db),
  ]);
  const todayIds = new Set(today.map((d) => d.id));
  const others = consultants.filter((d) => !todayIds.has(d.id));
  return {
    today: today.map(shapeDoctor),
    others: others.map(shapeDoctor),
    hospital_admin: admin,
    can_become_lab_only: Boolean(visit[0]?.can_become_lab_only),
  };
}

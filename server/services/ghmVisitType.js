import { FOLLOW_UP, visitTypeNameSql } from "../../shared/visitTypeName.js";

const cameBefore = (a, d) => `(
  COALESCE(appointment_patient_came_before(${a}.patient_id, ${d}::date), FALSE)
  OR COALESCE(${a}.appointment_date < ${d}::date
       AND lower(${a}.status) IN ('seen', 'completed', 'checkedin', 'in_visit', 'in-progress'), FALSE)
)`;

const hasConsultedBefore = (a, d) => `EXISTS (
  SELECT 1 FROM consultations earlier
   WHERE earlier.patient_id = ${a}.patient_id AND earlier.visit_date < ${d}::date
)`;

export const shownVisitType = (a, d) => `(CASE
  WHEN appointment_is_new_type(${a}.visit_type) THEN
    CASE WHEN ${cameBefore(a, d)} THEN '${FOLLOW_UP}'
         ELSE COALESCE(NULLIF(btrim(${a}.visit_type), ''), 'New') END
  WHEN ${visitTypeNameSql(`${a}.visit_type`)} = '${FOLLOW_UP}'
       AND ${a}.patient_id IS NOT NULL
       AND ${d} IS NOT NULL
       AND NOT ${cameBefore(a, d)}
       AND NOT ${hasConsultedBefore(a, d)} THEN 'New'
  ELSE ${a}.visit_type END)`;

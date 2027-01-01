import { LAB_ONLY_DOCTOR, LAB_ONLY_LABEL, doctorLabel } from "../../../shared/labOnly.js";

const REFERRING_ROLES = ["consultant", "mo", "rx_mo"];

const quoted = (value) => `'${value.replace(/'/g, "''")}'`;
const isDoctor = (alias) => `
  ${alias}.role IN (${REFERRING_ROLES.map(quoted).join(", ")})
  AND lower(btrim(${alias}.name)) <> lower(${quoted(LAB_ONLY_DOCTOR)})`;

const nameOf = (id) => `(SELECT d.name FROM doctors d WHERE d.id = ${id} AND ${isDoctor("d")})`;

export const REFERRER_NAME_SQL = (orderedBy, visit) => `COALESCE(
  ${nameOf(`${visit}.assigned_doctor_id`)},
  (SELECT d.name FROM bills b JOIN doctors d ON d.id = b.consultant_id
    WHERE b.visit_id = ${visit}.id AND b.status <> 'cancelled' AND ${isDoctor("d")}
    ORDER BY b.id DESC LIMIT 1),
  ${nameOf(`${visit}.assigned_sd_id`)},
  ${nameOf(orderedBy)},
  (SELECT d.name FROM giniflow_visits past JOIN doctors d ON d.id = past.assigned_doctor_id
    WHERE past.patient_id = ${visit}.patient_id AND past.visit_date < ${visit}.visit_date
      AND ${isDoctor("d")}
    ORDER BY past.visit_date DESC LIMIT 1))`;

export const CASE_REFERRER_SQL = (payload) => `btrim(
  COALESCE(${payload}->'referral_doctor'->>'title', '') || ' ' ||
  COALESCE(${payload}->'referral_doctor'->>'first_name', '') || ' ' ||
  COALESCE(${payload}->'referral_doctor'->>'last_name', ''))`;

export const referrerLabel = (name) => {
  const clean = doctorLabel(String(name || "").trim());
  if (!clean || clean === LAB_ONLY_LABEL) return clean;
  return /^dr\.?\s/i.test(clean) ? clean : `Dr. ${clean}`;
};

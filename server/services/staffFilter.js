import pool from "../config/db.js";

const MO_ROLES = new Set(["mo", "rx_mo"]);

const normalizedSql = (column) =>
  `trim(regexp_replace(lower(${column}), '[.[:space:]]+', ' ', 'g'))`;

const normalizeName = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/[.\s]+/g, " ")
    .trim();

export async function resolveStaffFilter(rawId, db = pool) {
  const id = Number.parseInt(rawId, 10);
  if (!Number.isInteger(id) || id <= 0) return null;
  const { rows } = await db.query(
    `SELECT d.name, d.short_name, lower(d.role) AS role,
            ARRAY(SELECT ${normalizedSql("o.name")} FROM doctors o
                   WHERE o.id <> d.id AND o.is_active AND o.name IS NOT NULL) AS other_full_names
       FROM doctors d WHERE d.id = $1`,
    [id],
  );
  const staff = rows[0];
  if (!staff) return { id, isMo: false, names: [], ownNames: [] };
  const fullName = normalizeName(staff.name);
  const shortName = normalizeName(staff.short_name);
  const names = [...new Set([fullName, shortName].filter(Boolean))];
  const takenByOthers = new Set(staff.other_full_names);
  const ownNames = names.filter((n) => n === fullName || !takenByOthers.has(n));
  return { id, isMo: MO_ROLES.has(staff.role), names, ownNames };
}

const matchByNameThenId = (idCol, nameCol, idParam, namesParam) =>
  `(CASE WHEN NULLIF(trim(${nameCol}), '') IS NULL THEN ${idCol} = ${idParam}
         ELSE ${normalizedSql(nameCol)} = ANY(${namesParam}::text[]) END)`;

export function consultationStaffSql(staff, alias, idParam, namesParam) {
  const prefix = staff.isMo ? "mo" : "con";
  return matchByNameThenId(
    `${alias}.${prefix}_doctor_id`,
    `${alias}.${prefix}_name`,
    idParam,
    namesParam,
  );
}

export function appointmentStaffSql(alias, idParam, namesParam) {
  return matchByNameThenId(`${alias}.doctor_id`, `${alias}.doctor_name`, idParam, namesParam);
}

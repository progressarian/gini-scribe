import { readFileSync } from "node:fs";
import pool from "../../config/db.js";
import { NABH_LOGO_DATA_URI } from "../../templates/prescriptionTemplate.js";
import { logoStore } from "../prescriptionLogo.js";
import {
  DEFAULT_LAB_REPORT_LAYOUT,
  normalizeLabReportLayout,
} from "../../../shared/labReportLayout.js";

const KEY = "lab_report_layout";
const IMAGE_NAME = "lab_report_image";

const builtInLogo = () => {
  try {
    const png = readFileSync(new URL("../../templates/assets/bill-logo.png", import.meta.url));
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    return null;
  }
};

export const LAB_REPORT_IMAGES = {
  logo: logoStore("lab_report_logo", builtInLogo(), IMAGE_NAME),
  accreditation: logoStore("lab_report_accreditation_logo", NABH_LOGO_DATA_URI, IMAGE_NAME),
  "signature-1": logoStore("lab_report_signature_1", null, IMAGE_NAME),
  "signature-2": logoStore("lab_report_signature_2", null, IMAGE_NAME),
};

export async function getLabReportLayout(db = pool) {
  const { rows } = await db.query("SELECT value FROM app_kv WHERE key = $1", [KEY]);
  return normalizeLabReportLayout(rows[0]?.value);
}

export async function saveLabReportLayout(next, doctorId = null, db = pool) {
  const before = await getLabReportLayout(db);
  const after = normalizeLabReportLayout(next);
  await db.query(
    `WITH saved AS (
       INSERT INTO app_kv (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
     )
     INSERT INTO audit_log (doctor_id, action, entity_type, details)
     VALUES ($3, 'update_lab_report_layout', 'settings', $4::jsonb)`,
    [KEY, JSON.stringify(after), doctorId, JSON.stringify({ before, after })],
  );
  return after;
}

export const resetLabReportLayout = (doctorId = null, db = pool) =>
  saveLabReportLayout(DEFAULT_LAB_REPORT_LAYOUT, doctorId, db);

export async function labReportImages() {
  const [logo, accreditation, ...signatures] = await Promise.all(
    Object.values(LAB_REPORT_IMAGES).map((image) => image.get({ fresh: true })),
  );
  return {
    logo: logo.dataUri,
    accreditation: accreditation.dataUri,
    signatures: signatures.map((signature) => signature.dataUri),
  };
}

export async function labReportDesign(db = pool) {
  const [layout, images] = await Promise.all([getLabReportLayout(db), labReportImages()]);
  return { layout, images };
}

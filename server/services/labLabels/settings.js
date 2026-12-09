import pool from "../../config/db.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import {
  HEALTHRAY_CASE_PREFIX,
  LABEL_FIELD_KEYS,
  accessionFor,
  longestFloorAccession,
} from "../../../shared/labLabels.js";
import { assertFresh, writeLabAudit } from "./audit.js";

const HEALTHRAY_CASE_DIGITS = 6;

const SETTINGS_SQL = `SELECT width_mm, height_mm, font_size, fields, floor_case_prefix,
                             max_barcode_length, updated_at
                        FROM lab_label_settings WHERE id`;

const shape = (row) => ({
  widthMm: Number(row.width_mm),
  heightMm: Number(row.height_mm),
  fontSize: Number(row.font_size),
  fields: (row.fields || []).filter((key) => LABEL_FIELD_KEYS.includes(key)),
  floorCasePrefix: row.floor_case_prefix,
  maxBarcodeLength: row.max_barcode_length,
  updatedAt: row.updated_at,
});

export async function readLabelSettings(db = pool) {
  const { rows } = await db.query(SETTINGS_SQL);
  if (!rows[0]) throw httpError(500, "Label settings are missing — run the lab label migration");
  return shape(rows[0]);
}

export const longestAccession = (prefix, suffix) =>
  Math.max(
    longestFloorAccession(prefix, suffix),
    accessionFor(`${HEALTHRAY_CASE_PREFIX}${"9".repeat(HEALTHRAY_CASE_DIGITS)}`, suffix).length,
  );

export function barcodeTooLong({ prefix, maxLength, suffixes }) {
  return suffixes.filter((suffix) => longestAccession(prefix, suffix) > maxLength);
}

async function activeSuffixes(client) {
  const { rows } = await client.query(`SELECT suffix FROM lab_sample_types WHERE is_active`);
  return rows.map((row) => row.suffix);
}

export function updateLabelSettings(input, actorId, db = pool) {
  return inTransaction(async (client) => {
    const { rows } = await client.query(`${SETTINGS_SQL} FOR UPDATE`);
    const current = rows[0];
    if (!current) throw httpError(500, "Label settings are missing");
    if (!assertFresh(current, input.expectedUpdatedAt)) {
      throw httpError(409, "Someone else changed the label settings — reload to see them", {
        code: "stale",
      });
    }
    const fields = [...new Set(input.fields)];
    const tooLong = barcodeTooLong({
      prefix: input.floorCasePrefix,
      maxLength: input.maxBarcodeLength,
      suffixes: await activeSuffixes(client),
    });
    if (tooLong.length) {
      throw httpError(
        400,
        `Barcodes would be longer than ${input.maxBarcodeLength} characters for sample type ${tooLong.join(", ")}. Use a shorter case prefix or a higher limit`,
      );
    }
    const { rows: saved } = await client.query(
      `UPDATE lab_label_settings
          SET width_mm = $1, height_mm = $2, font_size = $3, fields = $4::jsonb,
              floor_case_prefix = $5, max_barcode_length = $6, updated_at = NOW(), updated_by = $7
        WHERE id
        RETURNING width_mm, height_mm, font_size, fields, floor_case_prefix, max_barcode_length, updated_at`,
      [
        input.widthMm,
        input.heightMm,
        input.fontSize,
        JSON.stringify(fields),
        input.floorCasePrefix,
        input.maxBarcodeLength,
        actorId,
      ],
    );
    const before = shape(current);
    const after = shape(saved[0]);
    await writeLabAudit(client, {
      actorId,
      entity: "label_settings",
      entityId: "settings",
      action: "update",
      before: { ...before, updatedAt: undefined },
      after: { ...after, updatedAt: undefined },
    });
    return after;
  }, db);
}

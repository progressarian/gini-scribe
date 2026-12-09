import pool from "../../config/db.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { assertFresh, writeLabAudit } from "./audit.js";
import { barcodeTooLong, readLabelSettings } from "./settings.js";

const COLUMNS = `t.id, t.name, t.suffix, t.healthray_sample_type_id, t.tube_colour,
                 t.default_stickers, t.sort, t.is_active, t.updated_at`;

const shape = (row) => ({
  id: row.id,
  name: row.name,
  suffix: row.suffix,
  healthraySampleTypeId: row.healthray_sample_type_id,
  tubeColour: row.tube_colour,
  defaultStickers: row.default_stickers,
  sort: row.sort,
  isActive: row.is_active,
  updatedAt: row.updated_at,
  reportCount: row.report_count === undefined ? undefined : Number(row.report_count),
  unprintedCount: row.unprinted_count === undefined ? undefined : Number(row.unprinted_count),
});

const auditView = (row) => {
  const { updatedAt, reportCount, unprintedCount, ...rest } = shape(row);
  return rest;
};

export async function listSampleTypes({ includeInactive = false } = {}, db = pool) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS},
            (SELECT count(*) FROM lab_report_sample_types r WHERE r.sample_type_id = t.id) AS report_count,
            (SELECT count(*) FROM giniflow_lab_samples s
              WHERE s.sample_type_id = t.id AND s.print_count = 0) AS unprinted_count
       FROM lab_sample_types t
      WHERE $1::boolean OR t.is_active
      ORDER BY t.is_active DESC, t.sort, t.name`,
    [includeInactive],
  );
  return rows.map(shape);
}

async function lockType(client, id) {
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM lab_sample_types t WHERE t.id = $1 FOR UPDATE`,
    [id],
  );
  if (!rows[0]) throw httpError(404, "Sample type not found");
  return rows[0];
}

async function refuseDuplicateSuffix(client, suffix, exceptId = null) {
  const { rows } = await client.query(
    `SELECT name FROM lab_sample_types WHERE is_active AND suffix = $1 AND id IS DISTINCT FROM $2`,
    [suffix, exceptId],
  );
  if (rows[0]) throw httpError(409, `Suffix ${suffix} is already used by ${rows[0].name}`);
}

async function refuseTooLong(client, suffix) {
  const settings = await readLabelSettings(client);
  const tooLong = barcodeTooLong({
    prefix: settings.floorCasePrefix,
    maxLength: settings.maxBarcodeLength,
    suffixes: [suffix],
  });
  if (tooLong.length) {
    throw httpError(
      400,
      `Suffix ${suffix} makes barcodes longer than ${settings.maxBarcodeLength} characters. Use a shorter suffix`,
    );
  }
}

export function createSampleType(input, actorId, db = pool) {
  return inTransaction(async (client) => {
    await refuseDuplicateSuffix(client, input.suffix);
    await refuseTooLong(client, input.suffix);
    const { rows } = await client.query(
      `INSERT INTO lab_sample_types (name, suffix, tube_colour, default_stickers, sort, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, name, suffix, healthray_sample_type_id, tube_colour, default_stickers, sort,
                 is_active, updated_at`,
      [
        input.name,
        input.suffix,
        input.tubeColour ?? null,
        input.defaultStickers,
        input.sort ?? 0,
        actorId,
      ],
    );
    await writeLabAudit(client, {
      actorId,
      entity: "sample_type",
      entityId: rows[0].id,
      action: "create",
      after: auditView(rows[0]),
    });
    return shape(rows[0]);
  }, db);
}

export function updateSampleType(id, input, actorId, db = pool) {
  return inTransaction(async (client) => {
    const current = await lockType(client, id);
    if (!assertFresh(current, input.expectedUpdatedAt)) {
      throw httpError(409, "Someone else changed this sample type — reload to see it", {
        code: "stale",
      });
    }
    if (current.is_active) await refuseDuplicateSuffix(client, input.suffix, id);
    await refuseTooLong(client, input.suffix);
    const { rows } = await client.query(
      `UPDATE lab_sample_types
          SET name = $2, suffix = $3, tube_colour = $4, default_stickers = $5, sort = $6,
              updated_at = NOW(), updated_by = $7
        WHERE id = $1
        RETURNING id, name, suffix, healthray_sample_type_id, tube_colour, default_stickers, sort,
                  is_active, updated_at`,
      [
        id,
        input.name,
        input.suffix,
        input.tubeColour ?? null,
        input.defaultStickers,
        input.sort ?? current.sort,
        actorId,
      ],
    );
    await writeLabAudit(client, {
      actorId,
      entity: "sample_type",
      entityId: id,
      action: "update",
      before: auditView(current),
      after: auditView(rows[0]),
    });
    return shape(rows[0]);
  }, db);
}

export function setSampleTypeActive(id, { active, expectedUpdatedAt }, actorId, db = pool) {
  return inTransaction(async (client) => {
    const current = await lockType(client, id);
    if (!assertFresh(current, expectedUpdatedAt)) {
      throw httpError(409, "Someone else changed this sample type — reload to see it", {
        code: "stale",
      });
    }
    if (current.is_active === active) return shape(current);
    if (active) {
      await refuseDuplicateSuffix(client, current.suffix, id);
      await refuseTooLong(client, current.suffix);
    } else {
      const { rows: waiting } = await client.query(
        `SELECT count(*)::int AS n FROM giniflow_lab_samples
          WHERE sample_type_id = $1 AND print_count = 0`,
        [id],
      );
      if (waiting[0].n > 0) {
        throw httpError(
          409,
          `${waiting[0].n} sample(s) of ${current.name} still need a label. Print or cancel them before turning this type off`,
        );
      }
    }
    const { rows } = await client.query(
      `UPDATE lab_sample_types SET is_active = $2, updated_at = NOW(), updated_by = $3
        WHERE id = $1
        RETURNING id, name, suffix, healthray_sample_type_id, tube_colour, default_stickers, sort,
                  is_active, updated_at`,
      [id, active, actorId],
    );
    await writeLabAudit(client, {
      actorId,
      entity: "sample_type",
      entityId: id,
      action: active ? "activate" : "deactivate",
      before: auditView(current),
      after: auditView(rows[0]),
    });
    return shape(rows[0]);
  }, db);
}

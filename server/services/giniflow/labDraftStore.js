import pool from "../../config/db.js";

let tableFound = false;

export async function draftsReady(db = pool) {
  if (!tableFound) {
    const { rows } = await db.query(`SELECT to_regclass('public.lab_result_drafts') AS found`);
    tableFound = Boolean(rows[0].found);
  }
  return tableFound;
}

const columnOf = ({ caseNo }) => (caseNo ? "lab_case_no" : "lab_order_id");
const refOf = ({ orderId, caseNo }) => caseNo || orderId;

const conflict = () =>
  Object.assign(
    new Error("Someone else changed these results. Check the values shown now, then try again"),
    { status: 409, code: "stale_results" },
  );

export async function getDraft(target, db = pool) {
  if (!(await draftsReady(db))) return null;
  const { rows } = await db.query(
    `SELECT f.rows, f.cleared_ids, f.version, f.updated_at, d.name AS saved_by
       FROM lab_result_drafts f LEFT JOIN doctors d ON d.id = f.updated_by
      WHERE f.${columnOf(target)} = $1`,
    [refOf(target)],
  );
  const draft = rows[0];
  if (!draft) return null;
  return {
    rows: draft.rows,
    clearedIds: draft.cleared_ids,
    version: draft.version,
    savedAt: draft.updated_at,
    savedBy: draft.saved_by,
  };
}

export async function assertDraftVersion(target, version, db = pool) {
  const draft = await getDraft(target, db);
  if ((draft?.version ?? null) !== (version ?? null)) throw conflict();
  return draft;
}

export async function saveDraft(target, { rows, clearedIds, version, actorId }, db = pool) {
  if (!(await draftsReady(db))) {
    throw Object.assign(
      new Error("Saving is not ready yet — ask an administrator to update Scribe"),
      {
        status: 503,
      },
    );
  }
  const column = columnOf(target);
  const values = [refOf(target), JSON.stringify(rows), clearedIds, actorId ?? null];
  const saved = version
    ? await db.query(
        `UPDATE lab_result_drafts
            SET rows = $2::jsonb, cleared_ids = $3::int[], updated_by = $4, updated_at = NOW(),
                version = gen_random_uuid()
          WHERE ${column} = $1 AND version = $5::uuid RETURNING id`,
        [...values, version],
      )
    : await db.query(
        `INSERT INTO lab_result_drafts (${column}, rows, cleared_ids, updated_by)
         VALUES ($1, $2::jsonb, $3::int[], $4)
         ON CONFLICT (${column}) DO NOTHING RETURNING id`,
        values,
      );
  if (!saved.rowCount) throw conflict();
}

export async function dropDraft(target, version, db = pool) {
  if (!version) return;
  await db.query(
    `DELETE FROM lab_result_drafts WHERE ${columnOf(target)} = $1 AND version = $2::uuid`,
    [refOf(target), version],
  );
}

export async function keepDraftRows(client, target, keep) {
  if (!(await draftsReady(client))) return;
  const { rows } = await client.query(
    `SELECT rows FROM lab_result_drafts WHERE ${columnOf(target)} = $1 FOR UPDATE`,
    [refOf(target)],
  );
  if (!rows.length) return;
  const kept = keep ? await keep(rows[0].rows) : [];
  if (!kept.length) {
    await client.query(`DELETE FROM lab_result_drafts WHERE ${columnOf(target)} = $1`, [
      refOf(target),
    ]);
  } else if (kept.length !== rows[0].rows.length) {
    await client.query(
      `UPDATE lab_result_drafts SET rows = $2::jsonb, version = gen_random_uuid()
        WHERE ${columnOf(target)} = $1`,
      [refOf(target), JSON.stringify(kept)],
    );
  }
}

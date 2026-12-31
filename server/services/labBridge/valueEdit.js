import { patientAgeSql } from "../patientAgeSql.js";
import pool from "../../config/db.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { catalogTestsByIds } from "../giniflow/labCatalog.js";
import { readTypedValue, typedValueProblem } from "../../../shared/labBridge.js";
import { rangeFlag } from "./process.js";

const shown = (row) => `${row.comparator || ""}${row.value_text ?? ""}` || "no value";

async function lockResult(client, id) {
  const { rows } = await client.query(
    `SELECT r.id, r.status, r.value_text, r.value_numeric, r.comparator, r.qualitative,
            r.range_flag, r.is_critical, r.lab_test_catalog_id, c.name AS test_name, p.sex,
            ${patientAgeSql("p")} AS age,
            COALESCE(m.qualitative, FALSE) AS text_allowed
       FROM lab_analyzer_results r
       JOIN lab_test_catalog c ON c.id = r.lab_test_catalog_id
       LEFT JOIN lab_analyzer_test_map m ON m.id = r.map_id
       LEFT JOIN patients p ON p.id = r.patient_id
      WHERE r.id = $1
        FOR UPDATE OF r`,
    [id],
  );
  if (!rows[0]) throw httpError(404, "This result is no longer there. Reload the page");
  if (rows[0].status !== "pending") {
    throw httpError(409, "This result was already handled or replaced by a rerun. Reload the page");
  }
  return rows[0];
}

export function editValue(id, { value, reason, was }, actorId, db = pool) {
  return inTransaction(async (client) => {
    const row = await lockResult(client, id);
    if (was !== `${row.comparator || ""}${row.value_text ?? ""}`) {
      throw httpError(409, `This value is now ${shown(row)}. Check it and type it again`);
    }
    if (value === was) throw httpError(400, "This is the same value. Type the corrected one");
    const problem = typedValueProblem(value, { textAllowed: row.text_allowed });
    if (problem) throw httpError(400, problem);
    const typed = readTypedValue(value);
    const [test] = await catalogTestsByIds(
      [String(row.lab_test_catalog_id)],
      { sex: row.sex, ageYears: row.age },
      client,
    );
    const { flag, critical } = rangeFlag(typed.comparator ? null : typed.numeric, test?.range);
    const after = {
      value_text: typed.value,
      value_numeric: typed.numeric,
      comparator: typed.comparator,
      range_flag: flag,
      is_critical: critical,
    };
    await client.query(
      `UPDATE lab_analyzer_results
          SET value_text = $2, value_numeric = $3, comparator = $4, qualitative = NULL,
              range_flag = $5, is_critical = $6, sample_warnings = sample_warnings || $7::text,
              updated_at = now()
        WHERE id = $1`,
      [
        id,
        typed.value,
        typed.numeric,
        typed.comparator,
        flag,
        critical,
        `Changed by hand: ${row.test_name} ${shown(row)} → ${value} (${reason})`,
      ],
    );
    await client.query(
      `INSERT INTO lab_catalog_audit (entity, entity_id, action, before, after, actor_id)
       VALUES ('analyzer_result', $1, 'edit_value', $2, $3, $4)`,
      [
        String(id),
        {
          value_text: row.value_text,
          value_numeric: row.value_numeric,
          comparator: row.comparator,
          qualitative: row.qualitative,
          range_flag: row.range_flag,
          is_critical: row.is_critical,
        },
        { ...after, reason },
        actorId,
      ],
    );
    return { id, value, flag, critical };
  }, db);
}

import pool from "../../config/db.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { readTypedValue, typedValueProblem } from "../../../shared/labBridge.js";
import { lockMessage, refuseWhenNewer } from "./messages.js";
import { processIntake } from "./process.js";

const NOT_FIXABLE = "This analyzer is in Listen only mode, so its values are never saved";

const sentText = (result) => `${result.comparator || ""}${result.value ?? ""}`;

async function analyzerTests(client, modelId) {
  const { rows } = await client.query(
    `SELECT m.host_code AS code, string_agg(c.name, ' / ' ORDER BY c.name) AS name,
            bool_or(m.qualitative) AS text_allowed,
            CASE WHEN count(*) = 1 AND min(m.value_factor) = 1 THEN min(m.unit) END AS unit
       FROM lab_analyzer_test_map m JOIN lab_test_catalog c ON c.id = m.lab_test_catalog_id
      WHERE m.model_id = $1 AND m.is_active
      GROUP BY m.host_code ORDER BY 2`,
    [modelId],
  );
  return rows.map((row) => ({
    code: row.code,
    name: row.name,
    unit: row.unit,
    textAllowed: row.text_allowed,
  }));
}

async function loadMessage(client, id) {
  const { rows } = await client.query(
    `SELECT i.id, i.status, i.payload, i.raw_text, i.received_at, i.listen_only, i.analyzer_id,
            a.name AS analyzer, a.model_id
       FROM lab_bridge_intake i JOIN lab_analyzers a ON a.id = i.analyzer_id
      WHERE i.id = $1`,
    [id],
  );
  return rows[0];
}

export async function messageToFix(id, db = pool) {
  const message = await loadMessage(db, id);
  if (!message || !["failed", "unreadable"].includes(message.status)) {
    throw httpError(409, "This message was already handled. Reload the page");
  }
  const tests = await analyzerTests(db, message.model_id);
  const byCode = new Map(tests.map((test) => [test.code, test]));
  const sample = message.payload?.sample;
  return {
    id: Number(message.id),
    status: message.status,
    analyzer: message.analyzer,
    receivedAt: message.received_at,
    barcode: sample?.sampleId ?? "",
    qc: Boolean(sample?.qc),
    rawText: message.raw_text,
    results: (sample?.results ?? []).map((result, index) => ({
      index,
      code: result.code,
      testName: byCode.get(result.code)?.name ?? null,
      value: sentText(result),
      unit: result.unit || byCode.get(result.code)?.unit || null,
      textAllowed: byCode.get(result.code)?.textAllowed ?? false,
    })),
    tests,
  };
}

function correctedSample(message, { barcode, results }, tests) {
  const sent = message.payload?.sample ?? null;
  const sentResults = sent?.results ?? [];
  const byCode = new Map(tests.map((test) => [test.code, test]));
  const nameOf = (code) => byCode.get(code)?.name ?? `Code ${code}`;
  const changes = [];
  const used = new Set();
  const rows = results.map(({ index, code, value }) => {
    const original = index === null ? null : sentResults[index];
    if (index !== null && (!original || original.code !== code || used.has(index))) {
      throw httpError(409, "These values do not match the message. Close this and open it again");
    }
    if (original) used.add(index);
    else if (!byCode.has(code)) {
      throw httpError(400, `Code ${code} is not set up for this analyzer`);
    }
    if (original && value === sentText(original).trim()) return original;
    const problem = typedValueProblem(value, byCode.get(code));
    if (problem) throw httpError(400, `${nameOf(code)}: ${problem}`);
    changes.push(
      original
        ? `Changed by hand: ${nameOf(code)} ${sentText(original) || "no value"} → ${value}`
        : `Typed by hand: ${nameOf(code)} ${value}`,
    );
    return {
      ...(original ?? { code, flag: null, unit: null, rerun: false, alarms: [] }),
      ...readTypedValue(value),
      qualitative: null,
    };
  });
  const typedCodes = results.filter((row) => row.index === null).map((row) => row.code);
  const twice = typedCodes.find((code) => results.filter((row) => row.code === code).length > 1);
  if (twice) throw httpError(400, `${nameOf(twice)} is entered twice. Keep one of them`);
  sentResults.forEach((result, index) => {
    if (!used.has(index)) {
      changes.push(`Left out by hand: ${nameOf(result.code)} ${sentText(result)}`.trim());
    }
  });
  if (sent && sent.sampleId !== barcode) {
    changes.push(`Tube number changed by hand: ${sent.sampleId} → ${barcode}`);
  }
  return {
    changes,
    sample: {
      qc: false,
      reportedAt: null,
      ...sent,
      sampleId: barcode,
      barcodeError: sent?.sampleId === barcode ? Boolean(sent.barcodeError) : false,
      warnings: [...(sent?.warnings ?? []), ...changes],
      results: rows,
    },
  };
}

export async function fixMessage(id, body, actorId, db = pool) {
  try {
    return await inTransaction(async (client) => {
      await lockMessage(client, id);
      const message = await loadMessage(client, id);
      if (message.listen_only) throw httpError(409, NOT_FIXABLE);
      const tests = await analyzerTests(client, message.model_id);
      const { sample, changes } = correctedSample(message, body, tests);
      await refuseWhenNewer(client, id, sample);
      await client.query(
        `UPDATE lab_bridge_intake
            SET payload = payload || $2::jsonb, status = 'received', attempts = 0, error = NULL
          WHERE id = $1`,
        [id, JSON.stringify({ sample })],
      );
      await client.query(
        `INSERT INTO lab_catalog_audit (entity, entity_id, action, before, after, actor_id)
         VALUES ('bridge_intake', $1, 'fix', $2, $3, $4)`,
        [
          String(id),
          { status: message.status, payload: message.payload },
          { sample, changes },
          actorId,
        ],
      );
      const outcome = await processIntake(id, client);
      return { id, fixed: true, changes: changes.length, ...outcome };
    }, db);
  } catch (error) {
    if (error.status) throw error;
    console.error(`[lab-bridge] fixing intake ${id} failed:`, error.message);
    throw httpError(
      409,
      "These values still could not be saved, and the message was not changed. Check each value, or leave out the test that is wrong and try again",
    );
  }
}

import { patientAgeSql } from "../patientAgeSql.js";
import pool from "../../config/db.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { patientSearchCondition } from "../patientSearch.js";
import { prepareSamples } from "../labLabels/samples.js";
import { MATCH_METHOD } from "../../../shared/labBridge.js";
import { openOrdersOf, saveAlias } from "./tubeResolver.js";
import { reresolveUnmatched } from "./process.js";

const MAX_PATIENTS = 8;
const LINK_DAYS = 7;

export async function linkCandidates(q, db = pool) {
  const search = await patientSearchCondition(q, 1);
  if (!search || String(q).trim().length < 2) return { patients: [] };
  const { rows } = await db.query(
    `SELECT p.id, p.name, p.file_no, p.health_id, p.sex,
            ${patientAgeSql("p")} AS age
       FROM patients p WHERE ${search.sql}
      ORDER BY p.name LIMIT ${MAX_PATIENTS}`,
    search.params,
  );
  const patients = [];
  for (const row of rows) {
    const orders = await openOrdersOf(db, row.id, LINK_DAYS);
    patients.push({
      id: row.id,
      name: row.name,
      fileNo: row.file_no,
      healthId: row.health_id,
      sex: row.sex,
      age: row.age,
      orders: orders.map((order) => ({
        kind: order.kind,
        ref: order.ref,
        orderedAt: order.ordered_at,
        tests: order.tests,
      })),
    });
  }
  return { patients };
}

async function tubesOf(client, ref) {
  const { rows } = await client.query(
    `SELECT s.id, s.accession_no, st.name AS sample_type,
            COALESCE((SELECT array_agg(x->>'name') FROM jsonb_array_elements(s.tests) x), '{}') AS tests
       FROM giniflow_lab_samples s
       JOIN lab_sample_types st ON st.id = s.sample_type_id
      WHERE ${ref.kind === "case" ? "s.source = 'healthray_case' AND s.case_no = (SELECT patient_case_no FROM lab_cases WHERE case_no = $1)" : "s.lab_order_id = $1"}
      ORDER BY st.name`,
    [ref.kind === "case" ? ref.caseNo : ref.orderId],
  );
  return rows.map((row) => ({
    id: row.id,
    accession: row.accession_no,
    sampleType: row.sample_type,
    tests: row.tests,
  }));
}

async function barcodeInUse(client, barcode) {
  const { rows } = await client.query(
    `SELECT count(*) FILTER (WHERE status IN ('pending', 'verified'))::int AS used,
            count(*) FILTER (WHERE status = 'unmatched')::int AS waiting
       FROM lab_analyzer_results WHERE accession_no = $1`,
    [barcode],
  );
  return rows[0];
}

export async function linkBarcode({ barcode, orderId, caseNo, sampleId }, actorId, db = pool) {
  const code = String(barcode).trim();
  const ref = caseNo ? { kind: "case", caseNo } : { kind: "order", orderId };
  const linked = await inTransaction(async (client) => {
    const usage = await barcodeInUse(client, code);
    if (usage.used) {
      throw httpError(
        409,
        `Tube ${code} already has results waiting or on a record. Reject the waiting results first, then link it`,
      );
    }
    try {
      await prepareSamples(ref, actorId, client);
    } catch (error) {
      if (!error.status) throw error;
      throw httpError(409, error.message);
    }
    const tubes = await tubesOf(client, ref);
    if (!tubes.length) throw httpError(409, "This order has no tubes to link to");
    const tube = sampleId
      ? tubes.find((t) => t.id === sampleId)
      : tubes.length === 1
        ? tubes[0]
        : null;
    if (!tube) return { needsTube: true, tubes };
    const { rows: before } = await client.query(
      `SELECT sample_id, method FROM lab_sample_aliases WHERE barcode = $1`,
      [code],
    );
    await saveAlias(client, {
      barcode: code,
      sampleId: tube.id,
      method: MATCH_METHOD.MANUAL,
      actorId,
    });
    await client.query(
      `INSERT INTO lab_catalog_audit (entity, entity_id, action, before, after, actor_id)
       VALUES ('sample_alias', $1, 'link', $2, $3, $4)`,
      [code, before[0] ?? null, { sampleId: tube.id, accession: tube.accession, ...ref }, actorId],
    );
    return { tube, waiting: usage.waiting };
  }, db);
  if (linked.needsTube) return { barcode: code, needsTube: true, tubes: linked.tubes };
  const { resolved } = await reresolveUnmatched({ barcode: code }, db);
  return { barcode: code, tube: linked.tube, resolved };
}

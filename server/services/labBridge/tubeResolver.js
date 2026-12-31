import { patientAgeSql } from "../patientAgeSql.js";
import { catalogRowsFor } from "../giniflow/labCatalog.js";
import { CASE_NOT_CANCELLED_SQL } from "../giniflow/testsHold.js";
import { prepareSamples } from "../labLabels/samples.js";
import { MATCH_METHOD, parseForeignBarcode } from "../../../shared/labBridge.js";

const OPEN_DAYS = 2;
const REPEAT_SUFFIX = /[\s-]*RPT$/i;

const TUBE_SQL = `
  SELECT s.id, s.lab_order_id, s.source, s.case_no, s.patient_id, s.sample_type_id, p.sex,
         st.suffix,
         COALESCE((SELECT array_agg(x->>'name') FROM jsonb_array_elements(s.tests) x), '{}')
           AS test_names,
         ${patientAgeSql("p")} AS age
    FROM giniflow_lab_samples s
    JOIN lab_sample_types st ON st.id = s.sample_type_id
    LEFT JOIN patients p ON p.id = s.patient_id`;

const noTube = (reason) => ({ tube: null, method: null, reason });
const found = (tube, method) => ({ tube, method, reason: null });

async function tubeByAccession(client, accession) {
  const { rows } = await client.query(`${TUBE_SQL} WHERE s.accession_no = $1`, [accession]);
  return rows[0] || null;
}

async function tubeById(client, sampleId) {
  const { rows } = await client.query(`${TUBE_SQL} WHERE s.id = $1`, [sampleId]);
  return rows[0] || null;
}

async function aliasFor(client, barcode) {
  const { rows } = await client.query(
    `SELECT sample_id, method FROM lab_sample_aliases WHERE barcode = $1`,
    [barcode],
  );
  return rows[0] || null;
}

export async function saveAlias(client, { barcode, sampleId, method, actorId = null }) {
  const { rows } = await client.query(
    `INSERT INTO lab_sample_aliases (barcode, sample_id, method, linked_by)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (barcode) DO UPDATE
        SET sample_id = EXCLUDED.sample_id, method = EXCLUDED.method,
            linked_by = EXCLUDED.linked_by, updated_at = NOW()
      WHERE $3 = 'manual'
     RETURNING sample_id, method`,
    [barcode, sampleId, method, actorId],
  );
  return rows[0] || (await aliasFor(client, barcode));
}

export async function testIdsOf(client, testNames) {
  if (!testNames?.length) return new Set();
  const byName = await catalogRowsFor(testNames, {}, client);
  return new Set([...byName.values()].flat().map((param) => String(param.testId)));
}

const overlaps = (a, b) => [...a].some((id) => b.has(id));

async function pickTube(client, caseNo, wanted, suffix) {
  const { rows } = await client.query(`${TUBE_SQL} WHERE s.case_no = $1`, [caseNo]);
  if (!rows.length) return { tube: null, reason: `Case ${caseNo} has no tubes` };
  const bySuffix = suffix
    ? rows.filter((row) => row.suffix?.toUpperCase() === suffix.toUpperCase())
    : [];
  if (bySuffix.length === 1) return { tube: bySuffix[0], reason: null };
  const holding = [];
  for (const row of rows) {
    if (!wanted.size || overlaps(await testIdsOf(client, row.test_names), wanted)) {
      holding.push(row);
    }
  }
  if (holding.length === 1) return { tube: holding[0], reason: null };
  return {
    tube: null,
    reason: holding.length
      ? `The tests are on ${holding.length} tubes of case ${caseNo}; link the right tube by hand`
      : `No tube of case ${caseNo} holds these tests`,
  };
}

async function tubeCaseOf(client, ref) {
  const { rows } =
    ref.kind === "case"
      ? await client.query(`SELECT patient_case_no AS case_no FROM lab_cases WHERE case_no = $1`, [
          ref.caseNo,
        ])
      : await client.query(`SELECT case_no FROM giniflow_lab_orders WHERE id = $1`, [ref.orderId]);
  return rows[0]?.case_no ?? null;
}

async function attach(client, barcode, ref, { wanted, suffix, method }) {
  try {
    await prepareSamples(ref, null, client);
  } catch (error) {
    if (!error.status) throw error;
    return noTube(error.message);
  }
  const exact = await tubeByAccession(client, barcode);
  if (exact) return found(exact, MATCH_METHOD.LABEL);
  const caseNo = await tubeCaseOf(client, ref);
  if (!caseNo) return noTube("The order has no tubes yet");
  const picked = await pickTube(client, caseNo, wanted, suffix);
  if (!picked.tube) return noTube(picked.reason);
  await saveAlias(client, { barcode, sampleId: picked.tube.id, method });
  return found(picked.tube, method);
}

async function byCaseNumber(client, barcode, wanted) {
  const split = barcode.lastIndexOf("-");
  const caseNumber = split > 0 ? barcode.slice(0, split) : null;
  if (!caseNumber) return null;
  const { rows: cases } = await client.query(
    `SELECT case_no FROM lab_cases WHERE patient_case_no = $1 LIMIT 2`,
    [caseNumber],
  );
  if (!cases.length) return null;
  if (cases.length > 1) return noTube(`Case number ${caseNumber} belongs to more than one case`);
  return attach(
    client,
    barcode,
    { kind: "case", caseNo: cases[0].case_no },
    { wanted, suffix: barcode.slice(split + 1), method: MATCH_METHOD.CASE_NO },
  );
}

export async function openOrdersOf(client, patientId, days = OPEN_DAYS) {
  const { rows } = await client.query(
    `SELECT 'order' AS kind, o.id::text AS ref, o.created_at AS ordered_at,
            COALESCE(array_agg(t.test_name) FILTER (WHERE t.status <> 'cancelled'), '{}') AS tests
       FROM giniflow_lab_orders o
       JOIN giniflow_visits v ON v.id = o.visit_id
       LEFT JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
      WHERE v.patient_id = $1 AND o.kind = 'lab'
        AND o.sample_status NOT IN ('cancelled', 'reported', 'uploaded')
        AND o.created_at > NOW() - ($2::int * INTERVAL '1 day')
      GROUP BY o.id
     UNION ALL
     SELECT 'case', lc.case_no, lc.case_date::timestamptz, COALESCE(lc.test_names, '{}')
       FROM lab_cases lc
      WHERE lc.patient_id = $1 AND lc.case_date >= CURRENT_DATE - $2::int
        AND ${CASE_NOT_CANCELLED_SQL("lc")}
      ORDER BY 3 DESC`,
    [patientId, days],
  );
  return rows;
}

export const refOf = (order) =>
  order.kind === "case"
    ? { kind: "case", caseNo: order.ref }
    : { kind: "order", orderId: order.ref };

async function byFileNumber(client, barcode, foreign, wanted) {
  const { rows: patients } = await client.query(
    `SELECT id FROM patients WHERE upper(file_no) = upper($1) OR upper(ref_no) = upper($1) LIMIT 3`,
    [foreign.fileNo],
  );
  if (!patients.length) return noTube(`No patient has file number ${foreign.fileNo}`);
  if (patients.length > 1) {
    return noTube(
      `File number ${foreign.fileNo} belongs to more than one patient; link the tube by hand`,
    );
  }
  const fitting = [];
  for (const order of await openOrdersOf(client, patients[0].id)) {
    if (!order.tests.length) continue;
    if (!wanted.size || overlaps(await testIdsOf(client, order.tests), wanted)) fitting.push(order);
  }
  if (!fitting.length) {
    return noTube(`File number ${foreign.fileNo} has no open lab order with these tests`);
  }
  if (fitting.length > 1) {
    return noTube(
      `File number ${foreign.fileNo} has ${fitting.length} open lab orders with these tests; link the tube by hand`,
    );
  }
  return attach(client, barcode, refOf(fitting[0]), {
    wanted,
    suffix: foreign.suffix,
    method: MATCH_METHOD.FILE_NO,
  });
}

export async function resolveTube(
  client,
  barcode,
  { wanted = new Set(), unreadable = false, repeats = false } = {},
) {
  const code = String(barcode ?? "").trim();
  if (unreadable || !code) {
    return noTube(`The analyzer could not read the barcode (it sent ${code || "no number"})`);
  }
  const exact = await tubeByAccession(client, code);
  if (exact) return found(exact, MATCH_METHOD.LABEL);
  const alias = await aliasFor(client, code);
  if (alias) {
    const tube = await tubeById(client, alias.sample_id);
    if (tube) return found(tube, alias.method);
  }
  if (repeats && REPEAT_SUFFIX.test(code)) {
    const original = await tubeByAccession(client, code.replace(REPEAT_SUFFIX, ""));
    if (original) return found(original, MATCH_METHOD.LABEL);
  }
  const foreign = parseForeignBarcode(code);
  if (foreign) return byFileNumber(client, code, foreign, wanted);
  const byCase = await byCaseNumber(client, code, wanted);
  if (byCase) return byCase;
  return noTube(`No tube with barcode ${code}. Link it to a patient by hand`);
}

import pool from "../../config/db.js";
import { httpError, inTransaction } from "../billing/transaction.js";
import { reportIdsFor } from "../giniflow/labCatalog.js";
import { CASE_NOT_CANCELLED_SQL } from "../giniflow/testsHold.js";
import { resolveVisitForCase } from "../giniflow/labStation.js";
import {
  FLOOR_CASE_DIGITS,
  REPRINT_REASON_MAX,
  SAMPLE_SOURCE,
  accessionFor,
} from "../../../shared/labLabels.js";
import { readLabelSettings } from "./settings.js";
import {
  catalogTestIdByName,
  rememberTestSampleType,
  testSampleTypesByName,
} from "./reportSampleTypes.js";
import { machineRouter, rememberTestMachines, saveCaseMachines } from "../labBridge/machines.js";

const ORIGIN = Object.freeze({ HEALTHRAY: "healthray", CATALOG: "catalog", MANUAL: "manual" });

const SAMPLE_SQL = `
  SELECT s.id, s.accession_no, s.case_no, s.source, s.lab_order_id, s.patient_id, s.visit_id,
         s.sample_type_id, s.healthray_sample_id, s.tests, s.sticker_count, s.print_count,
         s.first_printed_at, s.last_printed_at,
         t.name AS sample_type_name, t.suffix, t.tube_colour, t.tube_hex, t.default_stickers
    FROM giniflow_lab_samples s
    JOIN lab_sample_types t ON t.id = s.sample_type_id`;

const shapeSample = (row) => ({
  id: row.id,
  accessionNo: row.accession_no,
  caseNo: row.case_no,
  sampleType: {
    id: row.sample_type_id,
    name: row.sample_type_name,
    suffix: row.suffix,
    tubeColour: row.tube_colour,
    tubeHex: row.tube_hex,
  },
  tests: (row.tests || []).map((test) => test.name),
  testDetails: (row.tests || []).map((test) => ({ name: test.name, origin: test.origin })),
  stickerCount: row.sticker_count,
  printCount: row.print_count,
  firstPrintedAt: row.first_printed_at,
  lastPrintedAt: row.last_printed_at,
});

async function activeTypes(client) {
  const { rows } = await client.query(
    `SELECT id, name, suffix, healthray_sample_type_id, default_stickers
       FROM lab_sample_types WHERE is_active ORDER BY sort, name`,
  );
  return {
    byId: new Map(rows.map((row) => [row.id, row])),
    byHealthray: new Map(
      rows
        .filter((row) => row.healthray_sample_type_id !== null)
        .map((row) => [row.healthray_sample_type_id, row]),
    ),
  };
}

async function loadCase(client, caseNo) {
  const { rows } = await client.query(
    `SELECT lc.case_no, lc.patient_case_no, lc.patient_id, lc.test_names,
            lc.raw_list_json->'case_reports' AS case_reports,
            lc.raw_list_json->'sample_accessions_new' AS accessions,
            ${CASE_NOT_CANCELLED_SQL("lc")} AS live,
            COALESCE((SELECT array_agg(x.test_name) FROM giniflow_test_cancellations x
                       WHERE x.kind = 'healthray_case' AND x.case_no = lc.case_no
                         AND x.snapshot ? 'cancelledTest'), '{}') AS cancelled
       FROM lab_cases lc WHERE lc.case_no = $1 FOR UPDATE OF lc`,
    [caseNo],
  );
  const row = rows[0];
  if (!row) throw httpError(404, `No such lab case: ${caseNo}`);
  if (!row.live)
    throw httpError(409, `Case ${row.patient_case_no} was cancelled — no labels to print`);
  const cancelled = new Set(row.cancelled || []);
  return {
    source: SAMPLE_SOURCE.HEALTHRAY_CASE,
    caseNo: row.patient_case_no,
    labOrderId: null,
    patientId: row.patient_id,
    visitId: await resolveVisitForCase(client, caseNo),
    tests: (row.test_names || []).filter((name) => !cancelled.has(name)),
    cancelled,
    caseReports: row.case_reports || [],
    accessions: row.accessions || [],
  };
}

async function nextFloorCaseNo(client, orderId, prefix) {
  const { rows } = await client.query(
    `UPDATE giniflow_lab_orders o
        SET case_no = $2::text || CASE WHEN q.n < 10 ^ $3::int THEN lpad(q.n::text, $3::int, '0') ELSE q.n::text END
       FROM (SELECT nextval('lab_floor_case_seq') AS n) q
      WHERE o.id = $1 AND o.case_no IS NULL
      RETURNING o.case_no`,
    [orderId, prefix, FLOOR_CASE_DIGITS],
  );
  return rows[0]?.case_no;
}

async function loadOrder(client, orderId, settings) {
  const { rows } = await client.query(
    `SELECT o.id, o.case_no, o.visit_id, o.kind, o.sample_status, v.patient_id
       FROM giniflow_lab_orders o
       JOIN giniflow_visits v ON v.id = o.visit_id
      WHERE o.id = $1 FOR UPDATE OF o`,
    [orderId],
  );
  const order = rows[0];
  if (!order) throw httpError(404, "Lab order not found");
  if (order.kind !== "lab") throw httpError(400, "Only lab test orders need sample labels");
  if (order.sample_status === "cancelled") {
    throw httpError(409, "This order was cancelled — no labels to print");
  }
  const { rows: tests } = await client.query(
    `SELECT test_name FROM giniflow_lab_order_tests
      WHERE lab_order_id = $1 AND status <> 'cancelled' ORDER BY test_name`,
    [orderId],
  );
  const caseNo =
    order.case_no || (await nextFloorCaseNo(client, orderId, settings.floorCasePrefix));
  return {
    source: SAMPLE_SOURCE.FLOOR_ORDER,
    caseNo,
    labOrderId: order.id,
    patientId: order.patient_id,
    visitId: order.visit_id,
    tests: tests.map((row) => row.test_name),
    cancelled: new Set(),
    caseReports: [],
    accessions: [],
  };
}

const loadSource = (client, ref, settings) =>
  ref.kind === "case" ? loadCase(client, ref.caseNo) : loadOrder(client, ref.orderId, settings);

function healthrayNames(caseReports) {
  const names = new Map();
  for (const group of caseReports) {
    for (const report of group.reports || []) {
      names.set(report.case_report_id, report.report_name || report.name_to_be_printed);
    }
    for (const test of group.tests || []) {
      names.set(test.case_report_id, test.name || test.name_to_be_printed);
    }
  }
  return names;
}

function groupFromHealthray(source, types) {
  const names = healthrayNames(source.caseReports);
  const groups = new Map();
  const placed = new Set();
  for (const accession of source.accessions) {
    const type = types.byHealthray.get(Number(accession.sample_type_id));
    const tests = (accession.report_tests || [])
      .map((link) => names.get(link.case_report_id))
      .filter((name) => name && !source.cancelled.has(name));
    if (!type || !tests.length) continue;
    const group = groups.get(type.id) || {
      sampleTypeId: type.id,
      healthraySampleId: accession.sample_id || null,
      tests: [],
    };
    for (const name of tests) {
      if (!group.tests.some((test) => test.name === name)) {
        group.tests.push({ name, origin: ORIGIN.HEALTHRAY });
      }
      placed.add(name);
    }
    groups.set(type.id, group);
  }
  return { groups, placed };
}

async function groupFromCatalog(client, testNames, types) {
  const groups = new Map();
  const placed = new Set();
  if (!testNames.length) return { groups, placed };
  const ownTypes = await testSampleTypesByName(testNames, client);
  const byReport = testNames.filter((name) => !ownTypes.has(name));
  const reportsByTest = await reportIdsFor(byReport, client);
  const reportIds = [...new Set([...reportsByTest.values()].flat())];
  const { rows } = reportIds.length
    ? await client.query(
        `SELECT report_id::text AS report_id, sample_type_id FROM lab_report_sample_types
          WHERE report_id = ANY($1::bigint[])`,
        [reportIds],
      )
    : { rows: [] };
  const typesByReport = new Map();
  for (const row of rows) {
    if (!types.byId.has(row.sample_type_id)) continue;
    if (!typesByReport.has(row.report_id)) typesByReport.set(row.report_id, new Set());
    typesByReport.get(row.report_id).add(row.sample_type_id);
  }
  for (const name of testNames) {
    const typeIds =
      ownTypes.get(name) ||
      new Set((reportsByTest.get(name) || []).flatMap((id) => [...(typesByReport.get(id) || [])]));
    for (const typeId of typeIds) {
      const group = groups.get(typeId) || {
        sampleTypeId: typeId,
        healthraySampleId: null,
        tests: [],
      };
      group.tests.push({ name, origin: ORIGIN.CATALOG });
      groups.set(typeId, group);
      placed.add(name);
    }
  }
  return { groups, placed };
}

async function plannedGroups(client, source, types) {
  const fromHealthray = groupFromHealthray(source, types);
  const leftover = source.tests.filter((name) => !fromHealthray.placed.has(name));
  const fromCatalog = await groupFromCatalog(client, leftover, types);
  const groups = new Map(fromHealthray.groups);
  for (const [typeId, group] of fromCatalog.groups) {
    const existing = groups.get(typeId);
    if (!existing) groups.set(typeId, group);
    else
      existing.tests.push(
        ...group.tests.filter((t) => !existing.tests.some((e) => e.name === t.name)),
      );
  }
  const placed = new Set([...fromHealthray.placed, ...fromCatalog.placed]);
  return { groups, placed };
}

async function existingSamples(client, source) {
  const { rows } = await client.query(
    `SELECT id, sample_type_id, tests, print_count FROM giniflow_lab_samples
      WHERE case_no = $1 FOR UPDATE`,
    [source.caseNo],
  );
  return rows;
}

function insertSample(client, source, type, healthraySampleId, tests, actorId) {
  return client.query(
    `INSERT INTO giniflow_lab_samples
       (accession_no, case_no, source, lab_order_id, patient_id, visit_id, sample_type_id,
        healthray_sample_id, tests, sticker_count, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)`,
    [
      accessionFor(source.caseNo, type.suffix),
      source.caseNo,
      source.source,
      source.labOrderId,
      source.patientId,
      source.visitId,
      type.id,
      healthraySampleId,
      JSON.stringify(tests),
      type.default_stickers,
      actorId,
    ],
  );
}

async function saveGroups(client, source, groups, types, actorId) {
  const existing = await existingSamples(client, source);
  const liveTests = new Set(source.tests);
  const byType = new Map(existing.map((row) => [row.sample_type_id, row]));
  const movedTo = new Map(
    existing.flatMap((row) =>
      (row.tests || [])
        .filter((test) => test.origin === ORIGIN.MANUAL && liveTests.has(test.name))
        .map((test) => [test.name, row.sample_type_id]),
    ),
  );
  const autoFor = (typeId, planned) =>
    (planned ? planned.tests : []).filter(
      (test) => !movedTo.has(test.name) || movedTo.get(test.name) === typeId,
    );
  for (const row of existing) {
    const manual = (row.tests || []).filter(
      (test) => test.origin === ORIGIN.MANUAL && movedTo.get(test.name) === row.sample_type_id,
    );
    const planned = groups.get(row.sample_type_id);
    const auto = autoFor(row.sample_type_id, planned);
    const tests = [...auto.filter((a) => !manual.some((m) => m.name === a.name)), ...manual];
    if (!tests.length && row.print_count === 0) {
      await client.query(`DELETE FROM giniflow_lab_samples WHERE id = $1`, [row.id]);
      continue;
    }
    await client.query(
      `UPDATE giniflow_lab_samples
          SET tests = $2::jsonb, healthray_sample_id = COALESCE($3, healthray_sample_id),
              patient_id = $4, visit_id = COALESCE($5, visit_id), updated_at = NOW()
        WHERE id = $1`,
      [
        row.id,
        JSON.stringify(tests),
        planned?.healthraySampleId ?? null,
        source.patientId,
        source.visitId,
      ],
    );
  }
  for (const [typeId, group] of groups) {
    if (byType.has(typeId)) continue;
    const tests = autoFor(typeId, group);
    if (!tests.length) continue;
    await insertSample(
      client,
      source,
      types.byId.get(typeId),
      group.healthraySampleId,
      tests,
      actorId,
    );
  }
}

async function patientSummary(client, patientId) {
  if (!patientId) return null;
  const { rows } = await client.query(
    `SELECT id, name, health_id, file_no, sex,
            COALESCE(age, date_part('year', age(dob))::int) AS age
       FROM patients WHERE id = $1`,
    [patientId],
  );
  const row = rows[0];
  return row
    ? {
        id: row.id,
        name: row.name,
        healthId: row.health_id,
        fileNo: row.file_no,
        sex: row.sex,
        age: row.age,
      }
    : null;
}

async function readPlan(client, source, placed, types) {
  const { rows } = await client.query(
    `${SAMPLE_SQL} WHERE s.case_no = $1 ORDER BY t.sort, t.name`,
    [source.caseNo],
  );
  const samples = rows.map(shapeSample);
  const onTubes = new Set(samples.flatMap((sample) => sample.tests));
  const router = await machineRouter({ testNames: source.tests, caseNos: [source.caseNo] }, client);
  const testMachines = Object.fromEntries(
    source.tests.map((name) => [name, router.route(name, source.caseNo)]),
  );
  return {
    caseNo: source.caseNo,
    source: source.source,
    patient: await patientSummary(client, source.patientId),
    samples,
    unassigned: source.tests.filter((name) => !placed.has(name) && !onTubes.has(name)),
    sampleTypes: [...types.byId.values()].map((type) => ({
      id: type.id,
      name: type.name,
      suffix: type.suffix,
      defaultStickers: type.default_stickers,
    })),
    machines: router.machines,
    testMachines,
    withoutMachine: router.machines.length
      ? source.tests.filter((name) => !testMachines[name].source)
      : [],
  };
}

function requireTestOn(source, ref, testName) {
  if (source.tests.includes(testName)) return;
  throw httpError(404, `${testName} is not on this ${ref.kind === "case" ? "case" : "order"}`);
}

export function prepareSamples(ref, actorId, db = pool) {
  return inTransaction(async (client) => {
    const settings = await readLabelSettings(client);
    const source = await loadSource(client, ref, settings);
    const types = await activeTypes(client);
    const { groups, placed } = await plannedGroups(client, source, types);
    await saveGroups(client, source, groups, types, actorId);
    return readPlan(client, source, placed, types);
  }, db);
}

export function assignTestToSampleType(
  ref,
  { testName, sampleTypeId, remember = false },
  actorId,
  db = pool,
) {
  return inTransaction(async (client) => {
    const settings = await readLabelSettings(client);
    const source = await loadSource(client, ref, settings);
    const types = await activeTypes(client);
    const type = types.byId.get(Number(sampleTypeId));
    if (!type) throw httpError(400, "Choose a sample type that is switched on");
    requireTestOn(source, ref, testName);
    const remembered = remember
      ? await rememberTestSampleType(client, testName, type.id, actorId)
      : false;
    const manual = { name: testName, origin: ORIGIN.MANUAL };
    await client.query(
      `UPDATE giniflow_lab_samples
          SET tests = COALESCE((SELECT jsonb_agg(e) FROM jsonb_array_elements(tests) e
                                 WHERE NOT e @> $2::jsonb), '[]'::jsonb),
              updated_at = NOW()
        WHERE case_no = $1 AND tests @> jsonb_build_array($2::jsonb)`,
      [source.caseNo, JSON.stringify(manual)],
    );
    const { rows } = await client.query(
      `SELECT id FROM giniflow_lab_samples WHERE case_no = $1 AND sample_type_id = $2`,
      [source.caseNo, type.id],
    );
    if (rows[0]) {
      await client.query(
        `UPDATE giniflow_lab_samples SET tests = tests || $2::jsonb, updated_at = NOW() WHERE id = $1`,
        [rows[0].id, JSON.stringify([manual])],
      );
    } else {
      await insertSample(client, source, type, null, [manual], actorId);
    }
    const { groups, placed } = await plannedGroups(client, source, types);
    await saveGroups(client, source, groups, types, actorId);
    return { ...(await readPlan(client, source, placed, types)), remembered };
  }, db);
}

export function assignTestMachine(
  ref,
  { testName, modelIds, remember = false },
  actorId,
  db = pool,
) {
  return inTransaction(async (client) => {
    const settings = await readLabelSettings(client);
    const source = await loadSource(client, ref, settings);
    requireTestOn(source, ref, testName);
    await saveCaseMachines(client, { caseNo: source.caseNo, testName, modelIds }, actorId);
    const remembered = remember
      ? await rememberTestMachines(
          client,
          await catalogTestIdByName(client, testName),
          modelIds,
          actorId,
        )
      : false;
    const types = await activeTypes(client);
    const { placed } = await plannedGroups(client, source, types);
    return { ...(await readPlan(client, source, placed, types)), remembered };
  }, db);
}

export function recordPrint({ samples, reprintReason }, actorId, db = pool) {
  const reason =
    typeof reprintReason === "string" ? reprintReason.trim().slice(0, REPRINT_REASON_MAX) : "";
  return inTransaction(async (client) => {
    const ids = samples.map((sample) => sample.id);
    const { rows } = await client.query(
      `SELECT id, case_no, print_count FROM giniflow_lab_samples WHERE id = ANY($1::uuid[]) FOR UPDATE`,
      [ids],
    );
    if (rows.length !== new Set(ids).size)
      throw httpError(404, "Some labels were not found — reload");
    if (new Set(rows.map((row) => row.case_no)).size > 1) {
      throw httpError(400, "Print labels for one patient case at a time");
    }
    const reprints = rows.filter((row) => row.print_count > 0);
    if (reprints.length && !reason) {
      throw httpError(400, "These labels were printed before. Give a reason for reprinting");
    }
    const copiesById = new Map(samples.map((sample) => [sample.id, sample.copies]));
    for (const row of rows) {
      const copies = copiesById.get(row.id);
      const isReprint = row.print_count > 0;
      await client.query(
        `INSERT INTO lab_label_prints (sample_id, copies, is_reprint, reason, printed_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [row.id, copies, isReprint, isReprint ? reason : null, actorId],
      );
      await client.query(
        `UPDATE giniflow_lab_samples
            SET print_count = print_count + 1, sticker_count = $2,
                first_printed_at = COALESCE(first_printed_at, NOW()), last_printed_at = NOW(),
                updated_at = NOW()
          WHERE id = $1`,
        [row.id, copies],
      );
    }
    return { caseNo: rows[0].case_no, sampleIds: ids };
  }, db);
}

export async function labelSheetData(sampleIds, db = pool) {
  const { rows } = await db.query(
    `${SAMPLE_SQL}
      WHERE s.id = ANY($1::uuid[])
      ORDER BY t.sort, t.name`,
    [sampleIds],
  );
  if (!rows.length) return { samples: [], patient: null, context: {} };
  const first = rows[0];
  const { rows: context } = await db.query(
    `SELECT p.name, p.health_id, p.file_no, p.sex, p.phone,
            COALESCE(p.age, date_part('year', age(p.dob))::int) AS age,
            v.token_no, d.name AS consultant,
            btrim(COALESCE(lc.raw_list_json->'referral_doctor'->>'title', '') || ' ' ||
                  COALESCE(lc.raw_list_json->'referral_doctor'->>'first_name', '') || ' ' ||
                  COALESCE(lc.raw_list_json->'referral_doctor'->>'last_name', '')) AS referral_doctor
       FROM (SELECT $1::int AS patient_id, $2::uuid AS visit_id, $3::text AS case_no) k
       LEFT JOIN patients p ON p.id = k.patient_id
       LEFT JOIN giniflow_visits v ON v.id = k.visit_id
       LEFT JOIN doctors d ON d.id = v.assigned_doctor_id
       LEFT JOIN lab_cases lc ON lc.patient_case_no = k.case_no`,
    [first.patient_id, first.visit_id, first.case_no],
  );
  const { rows: all } = await db.query(
    `SELECT DISTINCT jsonb_array_elements(tests)->>'name' AS name
       FROM giniflow_lab_samples WHERE case_no = $1 ORDER BY 1`,
    [first.case_no],
  );
  const row = context[0] || {};
  return {
    samples: rows.map(shapeSample),
    patient: {
      name: row.name,
      healthId: row.health_id,
      fileNo: row.file_no,
      sex: row.sex,
      age: row.age,
      phone: row.phone,
    },
    context: {
      tokenNo: row.token_no,
      consultant: row.consultant,
      referralDoctor: row.referral_doctor || null,
      allTests: all.map((test) => test.name),
    },
  };
}

import { catalogRowsFor, catalogTestsByIds } from "../giniflow/labCatalog.js";
import {
  computeFormulas,
  formulaAsNames,
  formulaInputs,
  formulaPatient,
  rangeText,
} from "../../../shared/labFormula.js";
import { rangeFlag } from "./process.js";

const nameKey = (name) =>
  String(name || "")
    .trim()
    .toLowerCase();

const linkOf = (tube) =>
  tube.labOrderId ? `order:${tube.labOrderId}` : tube.caseNo ? `case:${tube.caseNo}` : null;

const pendingOf = (tube) =>
  tube.results.filter((result) => result.status === "pending" && result.testId);

async function linkedTests(tubes, db) {
  const orderIds = [...new Set(tubes.map((tube) => tube.labOrderId).filter(Boolean))];
  const caseNos = [
    ...new Set(tubes.filter((tube) => !tube.labOrderId && tube.caseNo).map((tube) => tube.caseNo)),
  ];
  const links = new Map();
  if (orderIds.length) {
    const { rows } = await db.query(
      `SELECT lab_order_id, array_agg(test_name ORDER BY test_name) AS tests
         FROM giniflow_lab_order_tests WHERE lab_order_id = ANY($1::uuid[]) GROUP BY lab_order_id`,
      [orderIds],
    );
    for (const row of rows) links.set(`order:${row.lab_order_id}`, { tests: row.tests, saved: [] });
  }
  const caseLinks = new Map();
  if (caseNos.length) {
    const { rows } = await db.query(
      `SELECT DISTINCT ON (patient_case_no) patient_case_no, case_no, test_names
         FROM lab_cases WHERE patient_case_no = ANY($1::text[])
        ORDER BY patient_case_no, case_date DESC`,
      [caseNos],
    );
    for (const row of rows) {
      const link = `case:${row.patient_case_no}`;
      links.set(link, { tests: row.test_names || [], saved: [] });
      caseLinks.set(row.case_no, link);
    }
  }
  const { rows: saved } = await db.query(
    `SELECT lab_order_id, lab_case_no, test_name, result FROM lab_results
      WHERE result IS NOT NULL
        AND (lab_order_id = ANY($1::uuid[]) OR lab_case_no = ANY($2::text[]))`,
    [orderIds, [...caseLinks.keys()]],
  );
  for (const row of saved) {
    const link = caseLinks.get(row.lab_case_no) ?? `order:${row.lab_order_id}`;
    links.get(link)?.saved.push(row);
  }
  return links;
}

async function namesFor(params, db) {
  const names = new Map(params.map((param) => [param.testId, param.testName]));
  const unknown = params
    .flatMap((param) => formulaInputs(param.formula).map(String))
    .filter((id) => !names.has(id));
  if (unknown.length) {
    const { rows } = await db.query(
      `SELECT id, name FROM lab_test_catalog WHERE id = ANY($1::bigint[])`,
      [[...new Set(unknown)]],
    );
    for (const row of rows) names.set(String(row.id), row.name);
  }
  return names;
}

function measuredInputs(param, byId, seen = new Set()) {
  return formulaInputs(param.formula)
    .map(String)
    .filter((id) => !seen.has(id))
    .flatMap((id) => {
      seen.add(id);
      const input = byId.get(id);
      return input?.formula ? measuredInputs(input, byId, seen) : [id];
    });
}

function rangeReader(ids, db) {
  const cache = new Map();
  return ({ sex, age }) => {
    const key = `${sex}|${age}`;
    if (!cache.has(key)) {
      cache.set(
        key,
        catalogTestsByIds(ids, { sex, ageYears: age }, db).then(
          (tests) => new Map(tests.map((test) => [test.id, test.range])),
        ),
      );
    }
    return cache.get(key);
  };
}

export async function addCalculatedTests(tubes, db) {
  const linked = tubes.filter((tube) => tube.patient && linkOf(tube) && pendingOf(tube).length);
  if (!linked.length) return tubes;
  const links = await linkedTests(linked, db);
  const catalog = await catalogRowsFor(
    [...new Set([...links.values()].flatMap((link) => link.tests))],
    {},
    db,
  );
  const allParams = [...catalog.values()].flat();
  const names = await namesFor(allParams, db);
  const formulaIds = [
    ...new Set(allParams.filter((param) => param.formula).map((param) => param.testId)),
  ];
  if (!formulaIds.length) return tubes;
  const rangesFor = rangeReader(formulaIds, db);
  const formulaText = (param) => formulaAsNames(param.formula, (id) => names.get(id));

  for (const [link, { tests, saved }] of links) {
    const onLink = linked.filter((tube) => linkOf(tube) === link);
    const byId = new Map(
      tests.flatMap((test) => catalog.get(test) || []).map((param) => [param.testId, param]),
    );
    const formulas = [...byId.values()].filter((param) => param.formula);
    if (!formulas.length) continue;

    const savedByName = new Map(saved.map((row) => [nameKey(row.test_name), Number(row.result)]));
    const values = {};
    for (const param of byId.values()) {
      const value = savedByName.get(nameKey(param.testName));
      if (value !== undefined) values[param.testId] = value;
    }
    const pending = onLink.flatMap(pendingOf);
    for (const result of pending) {
      values[result.testId] =
        result.comparator || result.value === null ? null : Number(result.value);
      const param = byId.get(result.testId);
      if (param?.formula) result.formula = formulaText(param);
    }

    const { patient } = onLink[0];
    const computed = computeFormulas(
      formulas.map((param) => ({ ...param, id: param.testId })),
      values,
      formulaPatient({ sex: patient.sex, ageYears: patient.age }),
    );
    const ranges = await rangesFor(patient);
    const fromMachine = new Set(pending.map((result) => result.testId));
    for (const param of formulas) {
      if (fromMachine.has(param.testId)) continue;
      const inputs = measuredInputs(param, byId);
      const tube = onLink.find((item) =>
        pendingOf(item).some((result) => inputs.includes(result.testId)),
      );
      if (!tube) continue;
      const value = computed[param.testId] ?? null;
      const range = ranges.get(param.testId) ?? null;
      const { flag, critical } = rangeFlag(value, range);
      tube.calculated.push({
        testId: param.testId,
        testName: param.testName,
        value,
        unit: param.unit,
        refRange: rangeText(range ?? {}) || null,
        flag,
        critical,
        formula: formulaText(param),
        panelName: param.panelName,
        missing: inputs
          .filter((id) => !Number.isFinite(values[id]))
          .map((id) => names.get(id) || `Test ${id}`),
      });
    }
  }
  return tubes;
}

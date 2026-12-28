import { test, expect } from "@playwright/test";
import { apiAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { PATIENTS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

assertTestDatabase(process.env.DATABASE_URL);
const { processIntake, reresolveUnmatched } =
  await import("../../server/services/labBridge/process.js");
const { orderForAccession } = await import("../../server/services/labBridge/orders.js");
const { verifyResults } = await import("../../server/services/labBridge/review.js");

const TAG = "LB15";
const ids = {};
const field = {};

const addField = async (key, name, unit, formula = null) => {
  field[key] = String(
    (
      await one(
        `INSERT INTO lab_test_catalog (name, unit, formula, options) VALUES ($1, $2, $3, ARRAY['${TAG}']) RETURNING id`,
        [name, unit, formula],
      )
    ).id,
  );
};

const addReport = async (name, keys, serum) => {
  const { id } = await one(`INSERT INTO lab_report_catalog (name) VALUES ($1) RETURNING id`, [
    `${TAG} ${name}`,
  ]);
  for (const [i, key] of keys.entries()) {
    await query(`INSERT INTO lab_report_tests (report_id, test_id, sequence) VALUES ($1, $2, $3)`, [
      id,
      field[key],
      i + 1,
    ]);
  }
  await query(`INSERT INTO lab_report_sample_types VALUES ($1, $2)`, [id, serum]);
};

const tubeFor = async (...names) => {
  const order = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, kind, urgency, payment_status, sample_status)
     VALUES ($1, 'lab', 'today', 'paid', 'sample_received') RETURNING id`,
    [ids.visit],
  );
  await query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) SELECT $1, unnest($2::text[])`,
    [order.id, names.map((name) => `${TAG} ${name}`)],
  );
  const lab = await apiAs("lab");
  const plan = await (
    await lab.post(`/api/giniflow/stations/lab/labels/order/${order.id}/prepare`)
  ).json();
  return { order: order.id, accession: plan.samples[0].accessionNo };
};

const send = async (sampleId, entries) => {
  const { id } = await one(
    `INSERT INTO lab_bridge_intake (bridge_id, analyzer_id, idempotency_key, payload)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [
      ids.bridge,
      ids.analyzer,
      `lb15-${Math.random().toString(36).slice(2, 14)}`,
      {
        sample: {
          sampleId,
          qc: false,
          results: entries.map(([code, value]) => ({ code, value, numeric: Number(value) })),
        },
      },
    ],
  );
  await processIntake(id);
  return id;
};

const rowsOf = async (intake) =>
  (
    await query(
      `SELECT id::int, lab_test_catalog_id::text AS test, value_numeric::float AS value, status, unmatched_reason AS reason
         FROM lab_analyzer_results WHERE intake_id = $1 ORDER BY result_index`,
      [intake],
    )
  ).rows;

const brief = (rows) => rows.map(({ test: id, value, status }) => [id, value, status]);

const cleanUp = async () => {
  const analyzers = `(SELECT id FROM lab_analyzers WHERE name LIKE '${TAG}%')`;
  await query(`DELETE FROM lab_analyzer_results WHERE analyzer_id IN ${analyzers}`);
  await query(`DELETE FROM lab_analyzer_test_map WHERE notes = '${TAG}'`);
  await query(`DELETE FROM lab_bridge_intake WHERE analyzer_id IN ${analyzers}`);
  await query(`DELETE FROM lab_analyzers WHERE name LIKE '${TAG}%'`);
  await query(`DELETE FROM lab_bridges WHERE name LIKE '${TAG}%'`);
  await query(
    `DELETE FROM lab_results WHERE lab_order_id IN (SELECT id FROM giniflow_lab_orders WHERE visit_id = $1)`,
    [ids.visit ?? null],
  );
  await query(`DELETE FROM giniflow_visits WHERE id = $1`, [ids.visit ?? null]);
  await query(`DELETE FROM lab_report_catalog WHERE name LIKE '${TAG}%'`);
  await query(`DELETE FROM lab_test_catalog WHERE options = ARRAY['${TAG}']`);
};

test.describe.serial("LB15 one machine code for the same test under two names", () => {
  test.beforeAll(async () => {
    await cleanUp();
    const serum = (await one(`SELECT id FROM lab_sample_types WHERE suffix = 'S'`)).id;
    await addField("insulin", "Insulin Fasting", "µIU/mL");
    await addField("insulinF", "INSULIN F", "µIU/mL");
    await addField("glucose", "Blood Glucose Fasting", "mg/dL");
    await addField("homa", "HOMA - IR", null, `#${field.glucose} * #${field.insulinF} / 405`);
    await addField("morning", "Cortisol Morning", "µg/dL");
    await addField("evening", "Cortisol Serum Evening", "µg/dL");
    await addReport("Fasting Insulin", ["insulin"], serum);
    await addReport("HOMA-IR", ["glucose", "insulinF", "homa"], serum);
    await addReport("Cortisol AM", ["morning"], serum);
    await addReport("Cortisol PM", ["evening"], serum);
    const model = (await one(`SELECT id FROM lab_analyzer_models WHERE code = 'cobas-e411'`)).id;
    for (const [code, key] of [
      ["650", "insulinF"],
      ["650", "insulin"],
      ["280", "morning"],
      ["280", "evening"],
    ]) {
      await query(
        `INSERT INTO lab_analyzer_test_map (model_id, host_code, lab_test_catalog_id, notes) VALUES ($1, $2, $3, '${TAG}')`,
        [model, code, field[key]],
      );
    }
    ids.visit = (
      await one(
        `INSERT INTO giniflow_visits (patient_id, visit_date) VALUES ($1, CURRENT_DATE) RETURNING id`,
        [PATIENTS.general.id],
      )
    ).id;
    ids.bridge = (
      await one(`INSERT INTO lab_bridges (name) VALUES ('${TAG} Lab PC') RETURNING id`)
    ).id;
    ids.analyzer = (
      await one(
        `INSERT INTO lab_analyzers (bridge_id, model_id, name, transport, port, baud, data_bits, parity, stop_bits, mode)
         VALUES ($1, $2, '${TAG} e411', 'serial', 'COM3', 9600, 8, 'none', 1, 'host_query') RETURNING id`,
        [ids.bridge, model],
      )
    ).id;
  });

  test.afterAll(cleanUp);

  test("1. insulin ordered with HOMA fills both fields, and the machine is asked once", async () => {
    ids.tube = await tubeFor("Fasting Insulin", "HOMA-IR");
    const order = await orderForAccession(ids.bridge, ids.analyzer, ids.tube.accession);
    expect(order.tests).toEqual([{ code: "650" }]);
    ids.first = await send(ids.tube.accession, [["650", "10"]]);
    expect(brief(await rowsOf(ids.first))).toEqual([
      [field.insulinF, 10, "pending"],
      [field.insulin, 10, "pending"],
    ]);
  });

  test("2. each one alone still fills only its own field", async () => {
    const insulin = await tubeFor("Fasting Insulin");
    expect(brief(await rowsOf(await send(insulin.accession, [["650", "5"]])))).toEqual([
      [field.insulin, 5, "pending"],
    ]);
    const homa = await tubeFor("HOMA-IR");
    expect(brief(await rowsOf(await send(homa.accession, [["650", "6"]])))).toEqual([
      [field.insulinF, 6, "pending"],
    ]);
  });

  test("3. morning and evening cortisol are never filled from one result", async () => {
    const tube = await tubeFor("Cortisol AM", "Cortisol PM", "Fasting Insulin", "HOMA-IR");
    const rows = await rowsOf(
      await send(tube.accession, [
        ["650", "7"],
        ["280", "9"],
      ]),
    );
    expect(rows.filter((row) => row.status === "pending")).toHaveLength(2);
    expect(rows.find((row) => row.status === "unmatched").reason).toBe(
      "Host code 280 matches 2 tests ordered on this tube",
    );
  });

  test("4. a repeat labelled RPT lands on the original tube and replaces both values", async () => {
    for (const barcode of [`${ids.tube.accession} RPT`, `${ids.tube.accession}RPT`]) {
      ids.last = await send(barcode, [["650", "12"]]);
      expect(brief(await rowsOf(ids.last))).toEqual([
        [field.insulinF, 12, "pending"],
        [field.insulin, 12, "pending"],
      ]);
    }
    expect((await rowsOf(ids.first)).map((row) => row.status)).toEqual([
      "superseded",
      "superseded",
    ]);
    const unknown = await rowsOf(await send("LB15-NONE RPT", [["650", "12"]]));
    expect(unknown.map((row) => row.status)).toEqual(["unmatched"]);
  });

  test("5. scanning an RPT label does not order the whole tube again", async () => {
    const order = await orderForAccession(ids.bridge, ids.analyzer, `${ids.tube.accession} RPT`);
    expect(order).toMatchObject({ found: false, tests: [] });
  });

  test("6. verifying saves both on the order", async () => {
    const rows = await rowsOf(ids.last);
    const done = await verifyResults(
      rows.map((row) => row.id),
      null,
    );
    expect(done).toMatchObject({ verified: 2, skipped: [] });
    const saved = await query(
      `SELECT test_name, result::float FROM lab_results WHERE lab_order_id = $1 ORDER BY test_name`,
      [ids.tube.order],
    );
    expect(saved.rows).toEqual([
      { test_name: "INSULIN F", result: 12 },
      { test_name: "Insulin Fasting", result: 12 },
    ]);
  });

  test("7. an old unmatched insulin result attaches when matching is tried again", async () => {
    const tube = await tubeFor("Fasting Insulin", "HOMA-IR");
    const intake = await send(tube.accession, [["650", "8"]]);
    await query(`DELETE FROM lab_analyzer_results WHERE intake_id = $1 AND result_index > 0`, [
      intake,
    ]);
    await query(
      `UPDATE lab_analyzer_results SET status = 'unmatched', map_id = NULL, lab_test_catalog_id = NULL,
              unmatched_reason = 'Host code 650 matches 2 tests ordered on this tube' WHERE intake_id = $1`,
      [intake],
    );
    await reresolveUnmatched({ barcode: tube.accession });
    expect(brief(await rowsOf(intake))).toEqual([
      [field.insulinF, 8, "pending"],
      [field.insulin, 8, "pending"],
    ]);
  });
});

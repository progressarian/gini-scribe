import "./localEnv.mjs";
import fs from "node:fs";
import { prepareDatabase } from "../setup/prepare.mjs";
import { resetDatabase } from "../setup/reset.mjs";
import { closePool, one, query } from "../helpers/db.mjs";
import { insertRow } from "../helpers/builders.mjs";
import { seedLabCatalog } from "../fixtures/labCatalog.mjs";
import { CONSULTANTS, PIN, USERS } from "../fixtures/data.mjs";
import { LAB_ONLY_DOCTOR } from "../../shared/labOnly.js";
import appPool from "../../server/config/db.js";
import * as bills from "../../server/services/billing/bills.js";
import * as payments from "../../server/services/billing/payments.js";
import * as shifts from "../../server/services/billing/cashShifts.js";
import { generateBridgeKey } from "../../server/services/labBridge/keys.js";
import * as lab from "../../server/services/giniflow/labStation.js";
import * as mo from "../../server/services/giniflow/moStation.js";
import * as journey from "../../server/services/giniflow/journey.js";
import * as vitals from "../../server/services/giniflow/vitalsStation.js";
import * as reception from "../../server/services/giniflow/receptionStation.js";
import { prepareSamples } from "../../server/services/labLabels/samples.js";
import { promoteLabReport } from "../../server/services/giniflow/promote.js";
import { STORAGE_DIR, STORAGE_PORT, saveState } from "./labState.mjs";

const DESK = { actorId: USERS.reception.id, ip: "127.0.0.1", role: "reception" };
const EXTRA_USERS = [
  { id: 9021, name: "E2E MO", short_name: "MO", role: "mo" },
  { id: 9022, name: "E2E Rx MO", short_name: "RxMO", role: "rx_mo" },
  { id: 9023, name: "E2E Rx Desk", short_name: "RxDesk", role: "rx" },
  { id: 9024, name: "E2E Tech", short_name: "Tech", role: "tech" },
  { id: 9026, name: LAB_ONLY_DOCTOR, short_name: "Hospital Admin", role: "consultant" },
  { id: 9025, name: "E2E Guest", short_name: "Guest", role: "guest" },
];
const TESTS = [
  { name: "HbA1c", price: 500, tubes: ["W"] },
  { name: "Lipid Profile", price: 600, tubes: ["S"] },
  { name: "RFT", price: 700, tubes: ["S"] },
  { name: "Fasting Blood Sugar", price: 100 },
  { name: "TSH", price: 280, report: "TSH", tubes: ["S"] },
  { name: "FT4", price: 350, report: "FT4", tubes: ["S"] },
  { name: "Vit D", price: 900, outside: true },
  { name: "ABI", price: 800 },
  { name: "VPT", price: 700 },
  { name: "ECG", price: 300 },
  { name: "2D Echo", price: 2200 },
  { name: "X-Ray", price: 500 },
];
const ANALYZER_FIELDS = [
  { name: "TSH", unit: "uIU/mL", min: 0.27, max: 4.2, critical: 50, code: "820" },
  { name: "FT4", unit: "ng/dL", min: 0.93, max: 1.7, critical: null, code: "21" },
];
const SAMPLE_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);

const day = (offset = 0) =>
  new Date(Date.now() + 330 * 60000 + offset * 86400000).toISOString().slice(0, 10);

async function seedUsers() {
  for (const user of EXTRA_USERS)
    await insertRow("doctors", { ...user, pin: PIN, is_active: true });
}

async function seedMachines() {
  await query(
    `INSERT INTO flow_step_catalog
       (id, name, default_duration_min, station, assigned_role, display_order, machine,
        machine_short_name, machine_icon, order_test_name, bill_names, report_doc_types,
        machine_station)
     VALUES ('x_ray', 'X-Ray', 10, 'Lab', 'xray_tech', 9, TRUE, 'X-Ray', '🩻', 'X-Ray',
             '{X-Ray}', '{xray}', 'xray')
     ON CONFLICT (id) DO NOTHING`,
  );
}

async function seedAnalyzerReports() {
  for (const field of ANALYZER_FIELDS) {
    const test = await insertRow("lab_test_catalog", {
      name: field.name,
      unit: field.unit,
      input_type: "numeric",
    });
    const report = await insertRow("lab_report_catalog", { name: field.name });
    await insertRow("lab_report_tests", { report_id: report.id, test_id: test.id });
    await insertRow("lab_test_ranges", {
      test_id: test.id,
      min_value: field.min,
      max_value: field.max,
      max_critical: field.critical,
    });
    await query(`UPDATE giniflow_test_catalog SET lab_report_id = $1 WHERE test_name = $2`, [
      report.id,
      field.name,
    ]);
    field.testId = test.id;
  }
}

async function seedTubes() {
  for (const test of TESTS.filter((t) => t.tubes)) {
    await query(
      `INSERT INTO lab_report_sample_types (report_id, sample_type_id)
       SELECT c.lab_report_id, s.id
         FROM giniflow_test_catalog c, lab_sample_types s
        WHERE c.test_name = $1 AND s.suffix = ANY($2)`,
      [test.name, test.tubes],
    );
  }
}

async function seedPrices() {
  const group = await insertRow("service_groups", { code: "LABTEST", name: "Lab testing" });
  const sub = await insertRow("service_subgroups", {
    group_id: group.id,
    code: "LABTEST-1",
    name: "Tests and consultations",
  });
  const items = [
    { code: "CONS-NEW", name: "Consultation New", base_price: 1500, visit_type: "New" },
    { code: "CONS-FU", name: "Consultation Follow Up", base_price: 1000, visit_type: "Follow Up" },
  ];
  for (const item of items) {
    await insertRow("service_items", { ...item, subgroup_id: sub.id, kind: "consultation" });
  }
  for (const [index, test] of TESTS.entries()) {
    const catalogue = await one(
      `UPDATE giniflow_test_catalog SET price = $2, is_active = TRUE WHERE test_name = $1
       RETURNING id`,
      [test.name, test.price],
    );
    await insertRow("service_items", {
      code: `TEST-${index + 1}`,
      name: test.name,
      subgroup_id: sub.id,
      base_price: test.price,
      kind: "test",
      test_catalog_id: catalogue.id,
      is_outsourced: Boolean(test.outside),
    });
  }
  const [year, month] = day().split("-").map(Number);
  const start = month >= 4 ? year : year - 1;
  const fy = `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
  for (const [series, prefix] of [
    ["MAIN", "LT/"],
    ["RCPT", "LTR/"],
    ["CN", "LTC/"],
  ]) {
    await insertRow("bill_series", { series, fy, prefix, number_width: 6, next_no: 1 });
  }
  await insertRow("patient_schemes", { code: "lt_general", label: "General (lab test)" });
  await insertRow("category_payment_rules", {
    name: "General pays full",
    scheme_code: "lt_general",
    patient_pays: "full",
    remainder: "claim",
  });
}

let serial = 0;
async function patient(name, { age = 48, sex = "Male", ...extra } = {}) {
  serial += 1;
  const no = String(serial).padStart(2, "0");
  return insertRow("patients", {
    name: `LT${no} ${name}`,
    phone: `90001000${no}`,
    file_no: `LT_${no}`,
    health_id: `LT-HID-${no}`,
    age,
    sex,
    address: "12 Test Street, Mohali",
    scheme_code: "lt_general",
    ...extra,
  });
}

async function booking(person, { labOnly = false, offset = 0, ...extra } = {}) {
  return insertRow("appointments", {
    patient_id: person.id,
    patient_name: person.name,
    file_no: person.file_no,
    phone: person.phone,
    appointment_date: day(offset),
    visit_type: labOnly ? "Investigation" : "New Patient",
    doctor_id: labOnly ? null : CONSULTANTS.rahul.id,
    doctor_name: labOnly ? LAB_ONLY_DOCTOR : CONSULTANTS.rahul.name,
    ...extra,
  });
}

async function visitFor(person, { arrived = true, offset = 0, ...options } = {}) {
  const appointment = await booking(person, { offset, ...options });
  const visit = await insertRow("giniflow_visits", {
    patient_id: person.id,
    visit_date: day(offset),
    appointment_id: appointment.id,
    assigned_doctor_id: options.labOnly ? null : CONSULTANTS.rahul.id,
  });
  if (arrived) await reception.markArrived(visit.id, USERS.reception.id, appPool);
  return visit.id;
}

async function order(visit, tests, kind = "lab") {
  await mo.orderTests(visit, { urgency: "today", tests, actorId: USERS.admin.id }, appPool);
  const { rows } = await query(
    `SELECT id FROM giniflow_lab_orders WHERE visit_id = $1 AND kind = $2 ORDER BY created_at`,
    [visit, kind],
  );
  return rows.map((row) => row.id);
}

async function pay(visit) {
  const draft = await bills.openDraft(visit, DESK, appPool);
  const ready = await bills.setCategory(draft.id, { category: "lt_general" }, DESK, appPool);
  await payments.takePayments(
    ready.id,
    { version: ready.version, payments: [{ mode: "cash", amount: ready.totals.payable / 100 }] },
    DESK,
    appPool,
  );
  const paid = await bills.readBill(ready.id, appPool);
  await bills.finaliseBill(ready.id, { version: paid.version }, DESK, appPool);
}

const STEPS = [
  ["drawing", "collection"],
  ["sample_collected", "collection"],
  ["sample_sent", "collection"],
  ["sample_received", "processing"],
  ["processing", "processing"],
  ["results_ready", "processing"],
];

async function moveTo(orderId, status) {
  for (const [to, room] of STEPS) {
    const actorId = room === "processing" ? USERS.lab_admin.id : USERS.lab.id;
    await lab.advanceSample(orderId, { to, room, actorId }, appPool);
    if (to === status) return;
  }
}

async function paidAt(name, tests, status, options) {
  const person = await patient(name, options);
  const visit = await visitFor(person, options);
  const [orderId] = await order(visit, tests);
  await pay(visit);
  if (status) await moveTo(orderId, status);
  return { person, visit, orderId };
}

async function seedFrontDesk() {
  await visitFor(await patient("Arjun Fullday", { age: 52 }), { arrived: false });
  const unpaid = await visitFor(await patient("Bina Unpaid", { sex: "Female" }));
  await order(unpaid, ["HbA1c", "Lipid Profile"]);
}

async function seedLabStages() {
  await paidAt("Charan Tocall", ["HbA1c", "Lipid Profile"], null);
  await paidAt("Divya Collecting", ["RFT"], "drawing", { sex: "Female" });
  await paidAt("Esha Sent", ["RFT"], "sample_sent", { sex: "Female" });
  await paidAt("Farid Received", ["HbA1c"], "sample_received");
  await paidAt("Gita Processing", ["HbA1c", "Lipid Profile", "RFT"], "processing", {
    sex: "Female",
  });
  await paidAt("Harish Ready", ["RFT"], "results_ready");
  return paidAt("Indu Uploaded", ["RFT"], "results_ready", { sex: "Female" });
}

async function seedOutside() {
  await paidAt("Jatin Outside", ["Vit D"], "sample_collected");
  const late = await paidAt("Kamla Outsidelate", ["Vit D"], "sample_collected", { sex: "Female" });
  await lab.advanceSample(
    late.orderId,
    { to: "sent_outside", room: "collection", actorId: USERS.lab.id },
    appPool,
  );
  await query(`UPDATE giniflow_visits SET visit_date = visit_date - 3 WHERE id = $1`, [late.visit]);
}

async function seedHome() {
  const home = { home_collection: true };
  await booking(await patient("Lakhan Hometomorrow"), {
    offset: 1,
    time_slot: "10:00 AM",
    ...home,
  });
  await booking(await patient("Meena Homerefuse", { sex: "Female" }), {
    offset: 1,
    time_slot: "11:00 AM",
    ...home,
  });
  const today = await visitFor(await patient("Naresh Hometoday"), { arrived: false, ...home });
  await order(today, ["HbA1c"]);
  const release = await visitFor(await patient("Omkar Release"), home);
  const [orderId] = await order(release, ["RFT"]);
  await lab.collectAtHome({ orderId }, { actorId: USERS.lab.id }, appPool);
  for (const [to, room] of STEPS.slice(2)) {
    await lab.advanceSample(orderId, { to, room, actorId: USERS.lab_admin.id }, appPool);
  }
}

async function seedLabOnly() {
  await visitFor(await patient("Parul Labonly", { sex: "Female" }), {
    labOnly: true,
    arrived: false,
  });
  await visitFor(await patient("Qadir Changetolab"));
}

async function seedCancels() {
  await paidAt("Rekha Cancelbefore", ["HbA1c", "RFT"], null, { sex: "Female" });
  await paidAt("Sunil Cancelafter", ["HbA1c"], "processing");
}

async function withVitals(visit) {
  await vitals.startVitals(visit, USERS.nurse.id, appPool);
  await vitals.saveVitals(
    visit,
    { weight: 72, height: 168, bpSys: 128, bpDia: 82, pulse: 76, actorId: USERS.nurse.id },
    appPool,
  );
}

async function seedMachineTests() {
  for (const [name, tests] of [
    ["Tara Machines", ["ABI", "VPT"]],
    ["Uday Echoxray", ["X-Ray", "2D Echo"]],
  ]) {
    const visit = await visitFor(await patient(name));
    for (const test of tests) await order(visit, [test], "machine");
    await pay(visit);
    await withVitals(visit);
  }
}

async function seedDoctorSide() {
  await withVitals(await visitFor(await patient("Anand Moorder")));
}

async function seedAppRequests() {
  const tests = await patient("Veena Apprequest", { sex: "Female" });
  await insertRow("lab_test_requests", {
    patient_id: tests.id,
    test_names: ["HbA1c", "RFT"],
    collection_type: "home",
    address_house: "12",
    address_street: "Test Street",
    address_landmark: "Near Test Park",
    address_pincode: "160055",
    preferred_collection_date: day(2),
    subtotal: 1200,
    est_total: 1200,
  });
  await insertRow("app_service_requests", {
    patient_id: tests.id,
    service_id: "ultrasound",
    service_name: "Ultrasound",
    category: "test",
    requested_date: day(3),
  });
  const dates = await patient("Wasim Datechange");
  const appointment = await booking(dates, {
    offset: 4,
    time_slot: "10:00 AM",
    home_collection: true,
  });
  await insertRow("app_date_requests", {
    patient_id: dates.id,
    kind: "lab",
    appointment_id: appointment.id,
    collection: "home",
    from_date: day(3),
    requested_date: day(2),
  });
}

async function seedHealthrayCase() {
  const person = await patient("Xenia Hospitalcase", { sex: "Female" });
  const visit = await visitFor(person);
  await query(
    `INSERT INTO lab_cases (case_no, patient_case_no, case_uid, lab_case_id, patient_id,
                            test_names, case_date, case_status, raw_list_json)
     VALUES ('LT-HR-1', 'LT-HR-1', 'LT-HR-1', 998001, $1, ARRAY['HbA1c', 'Fasting Blood Sugar'],
             $2::date, 'Registered', jsonb_build_object('registered_at', NOW()::text))`,
    [person.id, day()],
  );
  await journey.ensurePlan(visit, appPool);
}

async function seedBenchCase() {
  const person = await patient("Bhanu Hospitalbench");
  const visit = await visitFor(person);
  await query(
    `INSERT INTO lab_cases (case_no, patient_case_no, case_uid, lab_case_id, patient_id,
                            test_names, case_date, case_status, raw_list_json)
     VALUES ('LT-HR-2', 'LT-HR-2', 'LT-HR-2', 998002, $1, ARRAY['HbA1c', 'Lipid Profile'],
             $2::date, 'Registered', jsonb_build_object('registered_at', NOW()::text))`,
    [person.id, day()],
  );
  await query(
    `INSERT INTO giniflow_lab_case_actions (case_no, action, actor_role)
     VALUES ('LT-HR-2', 'drawing_started', 'lab'), ('LT-HR-2', 'sample_taken', 'lab'),
            ('LT-HR-2', 'sample_sent', 'lab')`,
  );
  await journey.ensurePlan(visit, appPool);
}

async function seedFailedMessage({ analyzerId, bridgeId }) {
  const { person, orderId } = await paidAt("Chetan Failedsave", ["TSH", "FT4"], "processing");
  const plan = await prepareSamples({ orderId }, USERS.lab.id, appPool);
  const tube = plan.samples[0].accessionNo;
  const result = { flag: "N", unit: null, rerun: false, alarms: [], comparator: null };
  const started = `${day()}T09:15:51`;
  await insertRow("lab_bridge_intake", {
    bridge_id: bridgeId,
    analyzer_id: analyzerId,
    idempotency_key: `manual-failed-${tube}`,
    status: "failed",
    attempts: 5,
    error: 'date/time field value out of range: "0000-00-00T00:00:00"',
    payload: {
      sample: {
        sampleId: tube,
        qc: false,
        reportedAt: `${day()}T09:14:51`,
        warnings: [],
        barcodeError: false,
        results: [
          { ...result, code: "820", value: "3.10", numeric: 3.1, startedAt: started },
          { ...result, code: "21", value: "1.20", numeric: 1.2, startedAt: "0000-00-00T00:00:00" },
        ],
      },
    },
  });
  return { patient: person.name, tube };
}

async function seedAnalyzer() {
  const { key, prefix, hash } = generateBridgeKey();
  const bridge = await insertRow("lab_bridges", {
    name: "LT Lab PC",
    api_key_prefix: prefix,
    api_key_hash: hash,
    key_issued_at: new Date(),
  });
  const model = await one(`SELECT id FROM lab_analyzer_models WHERE code = 'cobas-e411'`);
  const analyzer = await insertRow("lab_analyzers", {
    bridge_id: bridge.id,
    model_id: model.id,
    name: "LT e411",
    transport: "tcp-server",
    port: "5106",
    mode: "host_query",
  });
  for (const field of ANALYZER_FIELDS) {
    await insertRow("lab_analyzer_test_map", {
      model_id: model.id,
      host_code: field.code,
      lab_test_catalog_id: field.testId,
    });
  }
  const tubes = [];
  for (const name of ["Yash Analyzer", "Zoya Analyzerhigh"]) {
    const { person, orderId } = await paidAt(name, ["TSH", "FT4"], "processing");
    const plan = await prepareSamples({ orderId }, USERS.lab.id, appPool);
    tubes.push({ patient: person.name, tube: plan.samples[0].accessionNo });
  }
  saveState({ bridgeKey: key, analyzerId: Number(analyzer.id), tubes });
  return { analyzerId: analyzer.id, bridgeId: bridge.id, tubes };
}

async function attachReport({ orderId, person }) {
  const name = `${person.id}_lab.pdf`;
  fs.mkdirSync(STORAGE_DIR, { recursive: true });
  const key = `patient-files_giniflow_lab_${name}`;
  fs.writeFileSync(`${STORAGE_DIR}/${key}`, SAMPLE_PDF);
  fs.writeFileSync(`${STORAGE_DIR}/${key}.type`, "application/pdf");
  await lab.advanceSample(
    orderId,
    {
      to: "uploaded",
      room: "processing",
      actorId: USERS.lab_admin.id,
      reportUrl: `http://127.0.0.1:${STORAGE_PORT}/storage/v1/object/patient-files/giniflow/lab/${name}`,
    },
    appPool,
  );
  await promoteLabReport(orderId, appPool);
}

async function main() {
  await prepareDatabase();
  await resetDatabase();
  await seedLabCatalog(query);
  await seedUsers();
  await seedMachines();
  await seedAnalyzerReports();
  await seedTubes();
  await seedPrices();
  await shifts.openShift({ opening_cash: 0 }, DESK, appPool);
  await seedFrontDesk();
  await attachReport(await seedLabStages());
  await seedOutside();
  await seedHome();
  await seedLabOnly();
  await seedCancels();
  await seedMachineTests();
  await seedAppRequests();
  await seedHealthrayCase();
  const { tubes, ...machine } = await seedAnalyzer();
  await seedDoctorSide();
  await seedBenchCase();
  tubes.push(await seedFailedMessage(machine));
  const { rows } = await query(
    `SELECT p.name, v.visit_date::text, v.current_status,
            string_agg(o.kind || ':' || o.payment_status || ':' || o.sample_status, ', ') AS orders
       FROM patients p
       LEFT JOIN giniflow_visits v ON v.patient_id = p.id
       LEFT JOIN giniflow_lab_orders o ON o.visit_id = v.id
      WHERE p.name LIKE 'LT%' GROUP BY p.id, p.name, v.visit_date, v.current_status ORDER BY p.id`,
  );
  console.table(rows);
  console.table(tubes);
}

try {
  await main();
} finally {
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await closePool();
  await appPool.end();
}

process.env.VALKEY_URL = "";
await import("../loadEnv.js");
const { default: pool } = await import("../config/db.js");
const { applyImport, planImport } = await import("../services/labBridge/admin/codes.js");

const APPLY = process.argv.includes("--apply");
const code = (testId, testName) => ({
  hostCode: "421",
  machineCode: "421",
  testId,
  testName,
  unit: null,
  valueFactor: 1,
  qualitative: false,
  loinc: null,
});
const ROWS = [
  code("154820", "Blood Urea Nitrogen"),
  code("900000067", "Blood Urea Nitrogen (BUN)"),
];

try {
  const { rows } = await pool.query(
    `SELECT id FROM lab_analyzer_models WHERE code = 'cobas-c311' AND is_active`,
  );
  if (rows.length !== 1) throw new Error("cobas c 311 model not found, nothing written");
  const modelId = rows[0].id;
  const plan = await planImport(modelId, ROWS);
  console.log(APPLY ? "Before" : "Dry run", plan.summary);
  if (plan.summary.unmatched || plan.summary.changed || plan.summary.duplicate)
    throw new Error("Unexpected plan, nothing written");
  if (APPLY) {
    const result = await applyImport(modelId, ROWS, null);
    console.log(`Saved ${result.applied} codes`);
    console.log("After", (await planImport(modelId, ROWS)).summary);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}

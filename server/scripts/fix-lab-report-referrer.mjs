import { spawnSync } from "node:child_process";
import "../loadEnv.js";

const { cronPool: pool } = await import("../config/db.js");
const { issuedReportFile } = await import("../services/lab/labReportIssue.js");
const { applyReferrerCorrection, correctedReportPdf, referrerCorrection } =
  await import("../services/lab/labReportReferrerFix.js");

const APPLY = process.argv.includes("--apply");
const DOCS = (process.argv.find((arg) => arg.startsWith("--docs=")) || "")
  .replace("--docs=", "")
  .split(",")
  .filter(Boolean)
  .map(Number);

const read = (tool, args, pdf) => {
  const { status, stdout, stderr } = spawnSync(tool, args, { input: pdf, encoding: "utf8" });
  if (status !== 0) throw new Error(`${tool} failed: ${stderr}`);
  return stdout;
};

const LOGO = "278x200";
const BARCODE_HEIGHT = 69;

const signaturesOn = (pdf) =>
  read("pdfimages", ["-list", "-l", "1", "-"], pdf)
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(([, , type]) => type === "image")
    .map(([, , , width, height]) => [Number(width), Number(height)])
    .filter(
      ([width, height]) =>
        width !== height && height !== BARCODE_HEIGHT && `${width}x${height}` !== LOGO,
    ).length;

const textOf = (pdf, referrer) => {
  const stdout = read("pdftotext", ["-raw", "-", "-"], pdf);
  if (!stdout.includes(referrer)) throw new Error("The referring doctor is not on the PDF");
  return stdout.replaceAll(referrer, "").replace(/\s+/g, "").split("").sort().join("");
};

const COUNT = `SELECT count(DISTINCT document_id)::int AS n FROM lab_reports`;
const LATEST = `
  SELECT DISTINCT ON (document_id) document_id, lab_order_id, lab_case_no
    FROM lab_reports WHERE document_id = ANY($1::int[]) OR cardinality($1::int[]) = 0
   ORDER BY document_id, version DESC`;

async function run() {
  if (APPLY && !DOCS.length) throw new Error("Name the documents: --apply --docs=1,2");
  const [{ n }] = (await pool.query(COUNT)).rows;
  const { rows } = await pool.query(LATEST, [DOCS]);
  console.log(`${APPLY ? "APPLY" : "DRY RUN"}: checking ${rows.length} of ${n} reports`);
  let due = 0;
  for (const row of rows) {
    if (!row.document_id) continue;
    const target = row.lab_case_no ? { caseNo: row.lab_case_no } : { orderId: row.lab_order_id };
    const correction = await referrerCorrection(target, pool);
    if (!correction) {
      console.log(`${row.document_id}: nothing to correct`);
      continue;
    }
    due += 1;
    const { was, now, report } = correction;
    const original = await issuedReportFile(report);
    const signatures = signaturesOn(original);
    const pdf = await correctedReportPdf(correction, { signatures }, pool);
    if (signaturesOn(pdf) !== signatures)
      throw new Error(`${row.document_id}: the signatures would change`);
    if (textOf(original, was) !== textOf(pdf, now))
      throw new Error(`${row.document_id}: more than the doctor would change on the PDF`);
    console.log(
      `${row.document_id} v${report.version}: ${was} -> ${now}, rest of text same, ${signatures} signatures kept`,
    );
    if (!APPLY) continue;
    const saved = await applyReferrerCorrection(correction, pdf, {}, pool);
    console.log(`${row.document_id}: saved as v${saved.version}`);
  }
  console.log(`${due} ${APPLY ? "corrected" : "to correct"}`);
}

try {
  await run();
} catch (e) {
  console.error("Stopped:", e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
  process.exit();
}

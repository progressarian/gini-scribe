import "../loadEnv.js";
import { appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import pool from "../config/db.js";
import { SUPABASE_URL, SUPABASE_SERVICE_KEY, STORAGE_BUCKET } from "../config/storage.js";
import { dayFirstISO } from "../../shared/reportDate.js";
import { getLabCanonical } from "../utils/labCanonical.js";
import { todayISO } from "../utils/labDate.js";
import { NOTE_LAB_SOURCES } from "../services/lab/labSources.js";
import { syncBiomarkersFromLatestLabs } from "../services/healthray/db.js";

const argument = (name) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const APPLY = process.argv.includes("--apply");
const LIST = process.argv.includes("--list");
const BACKUP = argument("backup");
if (APPLY && !BACKUP) throw new Error("--apply needs --backup=<file outside the repo>");

const TEST_NAMES = {
  "Hemoglobin (Hb)": "Hemoglobin",
  "TLC (Total Leucocyte Count)": "WBC",
  "RBC Count": "RBC",
  "Packed Cell Volume": "PCV",
  "Red Cell Distribution Width - CV": "RDW-CV",
  "Platelet Count": "Platelets",
  "PLATELETS COUNT": "Platelets",
  "Mean Platelet Volume (MPV)": "MPV",
  Neutrophil: "Neutrophils %",
  Lymphocyte: "Lymphocytes %",
  Eosinophils: "Eosinophils %",
  Monocytes: "Monocytes %",
  Basophils: "Basophils %",
  "Absolute Lymphocyte count": "Absolute Lymphocyte Count",
  "Absolute Eosinophil count": "Absolute Eosinophil Count",
  "Absolute Monocyte count": "Absolute Monocyte Count",
  "Hb A1C - Glycated Hb(Glycated": "HbA1c",
  "Mean Blood Glucose": "Mean Plasma Glucose",
  Triglyceride: "Triglycerides",
  "HDL Cholesterol": "HDL",
  "VLDL Cholesterol": "VLDL",
  "LDL Cholesterol": "LDL",
  "Non HDL Cholestrol": "Non-HDL",
  "LDL / HDL Cholesterol Ratio": "LDL/HDL Ratio",
  "Total / HDL Cholesterol Ratio": "Total/HDL Ratio",
  "Creatinine (Urine Spot Test)": "Urine Creatinine",
  "Microalbumin/Creatinine Ratio": "UACR",
  "Creatinine, Serum": "Creatinine",
  "GLOMERULAR FILTRATION RATE": "eGFR",
  "Fasting Blood Sugar .": "FBS",
  "Blood Glucose Fasting": "FBS",
  "Blood Glucose Random": "RBS",
  "HOMA - IR": "HOMA-IR",
  "Homa -B": "HOMA-B",
  "INSULIN F": "Fasting Insulin",
  "Insulin Fasting": "Fasting Insulin",
  "Triiodothyronine, Total (T3)": "T3",
  "Thyroxine, Total (T4)": "T4",
  "Calcium Serum": "Calcium",
  "Alkaline Phosphatase (ALP), Serum": "ALP",
  "Albumin Serum": "Albumin",
  "S. VITAMIN - D3": "Vitamin D",
  "Vitamin - B12 Level": "Vitamin B12",
  "Blood Urea Nitrogen": "BUN",
  "Sodium, Serum": "Sodium",
  "Potassium, Serum": "Potassium",
  "BUN / Creatinine Ratio": "BUN/Creatinine Ratio",
  "Urea / Creatinine Ratio": "Urea/Creatinine Ratio",
  "Adreno Corticotropic Hormone": "ACTH",
  "Cortisol [Morning]": "Cortisol",
  "Bilirubin, Total": "Total Bilirubin",
  "Bilirubin, Direct": "Direct Bilirubin",
  "Bilirubin, Indirect": "Indirect Bilirubin",
  "Aspartate Aminotransferase (AST/SGOT)": "SGOT (AST)",
  "Alanine Transferase (ALT/SGPT)": "SGPT (ALT)",
  "Leutinizing Hormone": "LH",
  "DHEA Sulphate": "DHEAS",
  "Testosterone Total": "Total Testosterone",
  "Follicle Stimulating Hormone(FSH)": "FSH",
  "Estradiol (E2)": "Estradiol",
  "Anti Mullerian Hormones": "AMH",
  "S. Ferritin": "Ferritin",
  "FIB 4 INDEX": "FIB-4 Index",
  "Osmolality - SERUM": "Serum Osmolality",
  "URINE OSMOLARITY": "Urine Osmolality",
  "Glucose Urine": "Urine Glucose",
  "Blood Urea Nitrogen Urine": "Urine Urea Nitrogen",
  "Prostate Specific Antigen (Total) PSA": "PSA",
  "pH, Urine": "Urine pH",
  "Specific Gravity": "Specific Gravity",
};

const testName = (printed, panel) => {
  if (TEST_NAMES[printed]) return TEST_NAMES[printed];
  if (/urine routine/i.test(panel) && !/urine/i.test(printed)) return `Urine ${printed}`;
  return printed;
};

const toTest = (row) => {
  const numeric = /^-?\d+(\.\d+)?$/.test(row.value);
  return {
    flag: row.flag,
    unit: row.unit,
    result: numeric ? Number(row.value) : null,
    result_text: numeric ? null : row.value,
    ref_range: row.ref,
    test_name: testName(row.printed, row.panel),
  };
};

export function readGiniReport(text) {
  const uhids = new Set();
  const collected = new Set();
  const reported = new Set();
  const rows = [];
  const unclear = [];
  let patientName = null;
  for (const page of text.split("\f")) {
    let at = null;
    let section = "";
    let heading = "";
    for (const raw of page.split("\n")) {
      const line = raw.trimEnd();
      const uhid = line.match(/UHID:\s*(\S+)/);
      if (uhid) uhids.add(uhid[1]);
      const took = line.match(/Collected On:\s*(\S+)/);
      if (took) collected.add(dayFirstISO(took[1]));
      const gave = line.match(/Reported On:\s*(\S+)/);
      if (gave) reported.add(dayFirstISO(gave[1]));
      const name = line.match(/^\s*Name:\s+(.*?)\s{2,}/);
      if (name) patientName = name[1];
      if (/^\s*TEST\s+RESULT\s+UNIT/.test(line)) {
        at = {
          result: line.indexOf("RESULT"),
          unit: line.indexOf("UNIT"),
          ref: line.indexOf("REFERENCE"),
        };
        continue;
      }
      if (!at) {
        if (/^\s{20,}\S/.test(line) && !/GINI|Gini|0172|Mohali/.test(line)) section = line.trim();
        continue;
      }
      if (/Lab Technician|^\s*Gurpreet Singh/.test(line)) {
        at = null;
        continue;
      }
      if (!line.trim() || /^\s*Method\s*:|End Of Report/.test(line)) continue;
      if (line.search(/\S/) > 12) {
        if (line.search(/\S/) < at.ref - 6) heading = line.trim();
        continue;
      }
      const printed = line.slice(0, at.result - 4).trim();
      const cell = line.slice(at.result - 4, at.unit - 1).trim();
      if (!cell || printed === "AGE") continue;
      if (line[at.result - 5] !== " " && line[at.result - 4] !== " ") {
        unclear.push(line);
        continue;
      }
      const [, flag, value] = cell.match(/^(?:([HL])\s+)?(.*)$/);
      rows.push({
        panel: heading || section,
        printed,
        flag: flag || null,
        value: value.replace(/^'|'$/g, ""),
        unit: line.slice(at.unit - 1, at.ref - 1).trim(),
        ref: line.slice(at.ref - 1).trim(),
      });
    }
  }
  return { uhids, collected, reported, rows, unclear, patientName };
}

function toExtraction(report) {
  const panels = new Map();
  for (const row of report.rows) {
    if (!panels.has(row.panel)) panels.set(row.panel, []);
    panels.get(row.panel).push(toTest(row));
  }
  return {
    lab_name: "GINI ADVANCED CARE HOSPITAL",
    report_date: [...report.reported][0],
    collection_date: [...report.collected][0] ?? null,
    patient_on_report: { name: report.patientName, patient_id: [...report.uhids][0] },
    panels: [...panels].map(([panel_name, tests]) => ({ panel_name, tests })),
    extraction_method: "pdf_text",
  };
}

function whyNotSafe(report, fileNo) {
  if (!report.rows.length) return "not a Gini lab report with readable text";
  if (report.uhids.size !== 1 || !report.uhids.has(fileNo))
    return `UHID on report is ${[...report.uhids]}, chart is ${fileNo}`;
  if (report.reported.size !== 1 || !report.reported.values().next().value)
    return `report dates ${[...report.reported]}`;
  if ([...report.reported][0] > todayISO()) return "future date";
  if (report.unclear.length) return `unclear lines: ${report.unclear.join(" / ")}`;
  return null;
}

async function pdfText(storagePath) {
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${STORAGE_BUCKET}/${storagePath}`, {
    headers: { Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`, apikey: SUPABASE_SERVICE_KEY },
  });
  if (!res.ok) throw new Error(`file download failed (${res.status})`);
  return execFileSync("pdftotext", ["-layout", "-", "-"], {
    input: Buffer.from(await res.arrayBuffer()),
    encoding: "utf8",
    stdio: ["pipe", "pipe", "ignore"],
  });
}

async function saveLabs(client, doc, extraction) {
  const saved = { inserted: 0, alreadyThere: 0, notesRemoved: [] };
  for (const panel of extraction.panels) {
    for (const test of panel.tests) {
      const canonical = getLabCanonical(test.test_name, test.unit) || test.test_name;
      const slot = [doc.patient_id, canonical, extraction.report_date];
      const notes = await client.query(
        `DELETE FROM lab_results WHERE patient_id = $1 AND canonical_name = $2
            AND test_date = $3::date AND source = ANY($4::text[]) RETURNING *`,
        [...slot, NOTE_LAB_SOURCES],
      );
      saved.notesRemoved.push(...notes.rows);
      const taken = await client.query(
        `SELECT 1 FROM lab_results WHERE patient_id = $1 AND canonical_name = $2
            AND test_date = $3::date LIMIT 1`,
        slot,
      );
      if (taken.rows.length) {
        saved.alreadyThere++;
        continue;
      }
      await client.query(
        `INSERT INTO lab_results
           (patient_id, document_id, test_date, panel_name, test_name, canonical_name, result,
            result_text, unit, flag, ref_range, source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'report_extract')`,
        [
          doc.patient_id,
          doc.id,
          extraction.report_date,
          panel.panel_name.slice(0, 100),
          test.test_name,
          canonical,
          test.result,
          test.result_text?.slice(0, 200) ?? null,
          test.unit || null,
          test.flag,
          test.ref_range || null,
        ],
      );
      saved.inserted++;
    }
  }
  return saved;
}

async function saveReport(doc, extraction) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rowCount } = await client.query(
      `UPDATE documents SET extracted_data = $1::jsonb
        WHERE id = $2 AND extracted_data->>'extraction_status' = 'failed'`,
      [JSON.stringify(extraction), doc.id],
    );
    if (!rowCount) {
      await client.query("ROLLBACK");
      return null;
    }
    const saved = await saveLabs(client, doc, extraction);
    if (APPLY) {
      appendFileSync(
        BACKUP,
        `${JSON.stringify({ doc: doc.id, before: doc.extracted_data, notes: saved.notesRemoved })}\n`,
        { mode: 0o600 },
      );
    }
    await client.query(APPLY ? "COMMIT" : "ROLLBACK");
    return saved;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function refreshBiomarkers(patientId) {
  const { rows } = await pool.query(
    `SELECT id FROM appointments WHERE patient_id = $1
      ORDER BY appointment_date DESC NULLS LAST LIMIT 1`,
    [patientId],
  );
  if (rows[0]) await syncBiomarkersFromLatestLabs(patientId, rows[0].id);
}

async function main() {
  const { rows: docs } = await pool.query(
    `SELECT d.id, d.patient_id, d.storage_path, d.extracted_data, p.file_no
       FROM documents d JOIN patients p ON p.id = d.patient_id
      WHERE d.doc_type = 'lab_report' AND d.mime_type = 'application/pdf'
        AND d.storage_path IS NOT NULL
        AND d.extracted_data->>'extraction_status' = 'failed'
        AND d.extracted_data->>'error_message' LIKE '%credit balance%'
      ORDER BY d.id`,
  );
  console.log(`${APPLY ? "APPLY" : "DRY RUN"}: ${docs.length} unread lab reports`);
  const total = { read: 0, skipped: 0, inserted: 0, alreadyThere: 0, notes: 0 };
  const patients = new Set();
  for (const doc of docs) {
    const report = readGiniReport(await pdfText(doc.storage_path));
    const problem = whyNotSafe(report, doc.file_no);
    if (problem) {
      total.skipped++;
      console.log(`skip ${doc.id} ${doc.file_no}: ${problem}`);
      continue;
    }
    const extraction = toExtraction(report);
    const saved = await saveReport(doc, extraction);
    if (!saved) continue;
    total.read++;
    total.inserted += saved.inserted;
    total.alreadyThere += saved.alreadyThere;
    total.notes += saved.notesRemoved.length;
    patients.add(doc.patient_id);
    console.log(
      `read ${doc.id} ${doc.file_no} ${extraction.report_date} new ${saved.inserted} already ${saved.alreadyThere} notes ${saved.notesRemoved.length}`,
    );
    if (LIST) {
      for (const t of extraction.panels.flatMap((p) => p.tests))
        console.log(`   ${t.test_name} = ${t.flag ?? ""} ${t.result ?? t.result_text} ${t.unit}`);
    }
  }
  if (APPLY) for (const patientId of patients) await refreshBiomarkers(patientId);
  console.log(JSON.stringify(total));
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  try {
    await main();
  } finally {
    await pool.end();
  }
}

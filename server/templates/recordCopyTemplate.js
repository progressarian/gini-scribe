import { escapeHtml } from "./prescriptionTemplate.js";

const STYLE = `
  body { font-family: Arial, Helvetica, sans-serif; font-size: 11px; color: #0f172a; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  h2 { font-size: 13px; margin: 16px 0 6px; break-after: avoid; }
  p { margin: 0 0 6px; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th, td { padding: 4px 6px; border: 1px solid #cbd5e1; text-align: left; vertical-align: top;
           overflow-wrap: anywhere; }
  th { background: #f1f5f9; }
  .muted { color: #475569; }`;

const cell = (value) =>
  value === null || value === undefined || value === "" ? "—" : escapeHtml(String(value));

const table = ({ title, columns, rows }) => `
  <h2>${escapeHtml(title)}</h2>
  ${
    rows.length
      ? `<table><thead><tr>${columns.map((c) => `<th>${escapeHtml(c)}</th>`).join("")}</tr></thead>
         <tbody>${rows
           .map((row) => `<tr>${row.map((v) => `<td>${cell(v)}</td>`).join("")}</tr>`)
           .join("")}</tbody></table>`
      : `<p class="muted">Nothing recorded.</p>`
  }`;

export const buildRecordCopyHtml = ({ patient, preparedOn, sections }) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Copy of records</title>
<style>${STYLE}</style></head><body>
  <h1>Copy of your records</h1>
  <p><b>${cell(patient.name)}</b> · File no ${cell(patient.file_no)}</p>
  <p class="muted">Gini Advanced Care Hospital, Mohali · Prepared on ${cell(preparedOn)} ·
    Questions: support@ginihealth.in</p>
  <p class="muted">This lists the main information held in Gini Scribe. Scanned files are listed by
    name; ask for any file you need.</p>
  ${sections.map(table).join("")}
</body></html>`;

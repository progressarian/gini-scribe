import { patientAgeSql } from "../patientAgeSql.js";
import pool from "../../config/db.js";
import { consultKey } from "./consultScope.js";
import { consultsOf } from "./visitConsults.js";
import { assertDoctorChosen } from "./printRx.js";
import { buildCard } from "./medicineCard.js";
import { renderHtmlToPdf } from "../prescriptionHtmlPdf.js";
import { getPrescriptionLogo, withAccreditationLogo } from "../prescriptionLogo.js";
import { getPrescriptionFooter } from "../prescriptionFooter.js";
import {
  addressFooterHtml,
  LETTERHEAD_CSS,
  letterheadHtml,
  promoHtml,
} from "../../templates/prescriptionTemplate.js";
import { ownFu } from "../ghmDayWindow.js";
import { SLOT_ICONS } from "./medicineCardIcons.js";
import { groupMedicineCard, takeAt } from "../../../shared/medicineCardGroups.js";
import { doctorLabel } from "../../../shared/labOnly.js";
import { formatWeekdayDate, formatDateTime } from "../../../shared/dateFormat.js";

const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

const icon = (name) =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SLOT_ICONS[name] || SLOT_ICONS.clock}</svg>`;

const CSS = `
  .mc{font-family:'Outfit',sans-serif;color:#1e1b4b;font-size:12px;padding-top:10px}
  .mc-bar{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:8px 2px 6px;border-bottom:1px solid #e5e7eb;font-family:'Outfit',sans-serif}
  .mc-bar h1{font-size:16px;margin:0;color:#1e1b4b;font-weight:700}
  .mc-who{font-size:12.5px;color:#374151;flex:1}
  .mc-who b{color:#1e1b4b}
  .mc-date{font-size:10.5px;color:#6b7280;white-space:nowrap}
  .mc-slot{margin:0 0 8px;break-inside:auto}
  .mc-head{display:flex;align-items:center;gap:8px;padding:5px 10px;border-radius:10px;background:#f5f3ff;border:1px solid #ddd6fe;break-inside:avoid;break-after:avoid;page-break-after:avoid}
  .mc-ico{width:24px;height:24px;border-radius:7px;background:#ede9fe;color:#6d28d9;display:flex;align-items:center;justify-content:center;flex-shrink:0}
  .mc-ico svg{width:15px;height:15px}
  .mc-label{flex:1;font-size:13px;font-weight:700;color:#1e1b4b}
  .mc-count{min-width:20px;height:20px;border-radius:10px;background:#7c5cff;color:#fff;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;padding:0 7px}
  .mc-med{margin:4px 0 0 20px;padding:5px 12px;border:1px solid #e5e7eb;border-radius:10px;background:#fff;line-height:1.3;break-inside:avoid;page-break-inside:avoid}
  .mc-name{font-size:13px;font-weight:700;color:#1e1b4b;overflow-wrap:anywhere}
  .mc-dose{font-size:11.5px;color:#374151;margin-top:1px}
  .mc-sub{font-size:11px;color:#6b7280;margin-top:2px;overflow-wrap:anywhere}
  .mc-inst{display:flex;align-items:center;gap:5px;font-size:11px;color:#374151;margin-top:2px}
  .mc-inst svg{flex-shrink:0;color:#6d28d9}
  .mc-tag{display:inline-block;font-size:9.5px;font-weight:700;padding:1px 7px;border-radius:12px;margin-left:6px;vertical-align:middle}
  .mc-new{background:#dcfce7;color:#166534}
  .mc-chg{background:#fef3c7;color:#92400e}
  .mc-ext{background:#dbeafe;color:#1e40af}
  .mc-empty{padding:24px;text-align:center;color:#6b7280;border:1px dashed #d1d5db;border-radius:14px}
  .mc-next{margin-top:10px;padding:8px 14px;border-radius:10px;background:#faf9ff;border:1px solid #ddd6fe;font-size:13px;break-inside:avoid}
  .mc-next b{color:#6d28d9}
  .rx-sheet .rx-header{border-radius:var(--r) var(--r) 0 0}
  .mc-close{margin-top:14px;border-radius:10px;overflow:hidden;break-inside:avoid;page-break-inside:avoid}
  .mc-legend{margin-top:10px;font-size:10.5px;color:#6b7280;line-height:1.5}
`;

const INFO_ICON = `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>`;

const FONTS_LINK = `<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Outfit:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">`;

const medHtml = (m) => {
  const dose = [m.dose, m.form, m.route, m.frequency, takeAt(m)].filter(Boolean).join(" · ") || "—";
  const tag = m.external
    ? `<span class="mc-tag mc-ext">Not from Gini${m.prescriber ? ` · ${esc(m.prescriber)}` : ""}</span>`
    : m.changeType === "new"
      ? `<span class="mc-tag mc-new">New</span>`
      : m.changeType === "changed"
        ? `<span class="mc-tag mc-chg">Dose changed${m.previousDose ? ` from ${esc(m.previousDose)}` : ""}</span>`
        : "";
  const forWhat = (m.forDiagnosis || []).filter(Boolean).join(", ");
  const sub = [m.composition, forWhat ? `for ${forWhat}` : null].filter(Boolean).join(" · ");
  return `<div class="mc-med">
    <div class="mc-name">${esc(m.name || "—")}${tag}</div>
    <div class="mc-dose">${esc(dose)}</div>
    ${sub ? `<div class="mc-sub">${esc(sub)}</div>` : ""}
    ${m.instruction ? `<div class="mc-inst">${INFO_ICON}<span>${esc(m.instruction)}</span></div>` : ""}
  </div>`;
};

const nextVisitText = (date) => formatWeekdayDate(date);

export function buildMedicineCardHtml({
  patient,
  card,
  printedAt,
  doctorName = null,
  nextVisit = null,
  logo = null,
  footer = null,
}) {
  const groups = groupMedicineCard(card);
  const slots = groups
    .map(
      (g) => `<section class="mc-slot">
        <div class="mc-head">
          <span class="mc-ico">${icon(g.icon)}</span>
          <span class="mc-label">${esc(g.label)}</span>
          <span class="mc-count">${g.medicines.length}</span>
        </div>
        ${g.medicines.map(medHtml).join("")}
      </section>`,
    )
    .join("");
  const who = [
    `<b>${esc(patient.name)}</b>`,
    esc(patient.file_no || ""),
    `${esc(patient.age ?? "")}${esc((patient.sex || "")[0] || "")}`,
  ]
    .filter((v) => v && v !== "<b></b>")
    .join(" · ");
  const closing = `${promoHtml(footer, logo || undefined)}${addressFooterHtml(footer)}`;
  const head = letterheadHtml(
    esc(doctorLabel(doctorName) || "Gini Advanced Care Hospital"),
    "",
    logo,
    footer,
  );

  return `<!doctype html><html><head><meta charset="utf-8">${FONTS_LINK}<style>${LETTERHEAD_CSS}${CSS}</style></head><body>
    <table class="rx-sheet">
    <thead><tr><td>
    ${head}
    <div class="mc-bar"><h1>Medicine card</h1><span class="mc-who">${who}</span><span class="mc-date">Printed ${esc(printedAt)}</span></div>
    </td></tr></thead>
    <tbody><tr><td>
    <main class="mc">
      ${slots || `<div class="mc-empty">No active medicines on record.</div>`}
      ${
        nextVisit
          ? `<div class="mc-next">Next visit: <b>${esc(nextVisitText(nextVisit))}</b></div>`
          : ""
      }
      ${
        card.counts?.external
          ? `<div class="mc-legend">Medicines marked <b>Not from Gini</b> were prescribed by another doctor. They are listed so your schedule is complete — the Gini pharmacy does not dispense them.</div>`
          : ""
      }
    </main>
    <div class="mc-close">${closing}</div>
    </td></tr></tbody>
    </table>
  </body></html>`;
}

export async function generateMedicineCardPdf(visitId, db = pool) {
  await assertDoctorChosen(visitId, db);
  const key = await consultKey(db, visitId);
  const consult = (await consultsOf(db, visitId))?.[key.side];
  const { rows } = await db.query(
    `SELECT p.id, p.name, ${patientAgeSql("p")} AS age, p.sex, p.file_no, a.doctor_name,
            CASE WHEN ${ownFu("a")} > v.visit_date THEN ${ownFu("a")}::text END AS next_visit
       FROM giniflow_visits v
       JOIN patients p ON p.id = v.patient_id
       LEFT JOIN appointments a ON a.id = COALESCE($2::int, v.appointment_id)
      WHERE v.id = $1`,
    [visitId, consult?.appointment_id ?? null],
  );
  if (!rows.length) throw Object.assign(new Error("Visit not found"), { status: 404 });
  return renderMedicineCardPdf(rows[0], await buildCard(rows[0].id, db, { visitId }));
}

export async function renderMedicineCardPdf(patient, card) {
  const [logo, footer] = await Promise.all([
    getPrescriptionLogo(),
    getPrescriptionFooter().then((saved) => withAccreditationLogo(saved)),
  ]);
  const printedAt = formatDateTime(new Date());
  const html = buildMedicineCardHtml({
    patient,
    card,
    printedAt,
    doctorName: patient.doctor_name,
    nextVisit: patient.next_visit,
    logo: logo?.dataUri,
    footer,
  });
  return {
    pdf: await renderHtmlToPdf(html),
    fileName: `medicine-card-${(patient.file_no || patient.id).toString().replace(/\W+/g, "_")}.pdf`,
  };
}

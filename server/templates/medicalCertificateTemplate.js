import { escapeHtml as escape, LETTERHEAD_CSS, letterheadHtml } from "./prescriptionTemplate.js";
import { normalizeHospital } from "../services/prescriptionFooter.js";
import { certificateDay } from "../../shared/medicalCertificate.js";

const CERTIFICATE_CSS = `
.mc-body{padding:20px 22px}
.mc-meta{font-family:var(--fm);font-size:11px;color:var(--ink3);display:flex;justify-content:space-between;gap:12px;margin-bottom:16px}
.mc-title{font-size:17px;font-weight:700;color:var(--nv);text-align:center;text-transform:uppercase;letter-spacing:.5px;margin-bottom:16px}
.mc-patient{background:var(--bg);border-left:3px solid var(--tl);border-radius:var(--r);padding:10px 12px;margin-bottom:18px}
.mc-patient-name{font-size:13.5px;font-weight:700;color:var(--ink)}
.mc-patient-meta{font-family:var(--fm);font-size:11px;color:var(--ink3);margin-top:2px}
.mc-text{font-size:13px;color:var(--ink);line-height:1.75;white-space:pre-wrap;overflow-wrap:break-word}
.mc-sign{margin-top:56px;display:flex;justify-content:flex-end;break-inside:avoid}
.mc-sign-box{min-width:240px;border-top:1px solid var(--bd);padding-top:8px}
.mc-sign-name{font-size:13px;font-weight:700;color:var(--nv)}
.mc-sign-cred{font-size:10.5px;color:var(--ink3);line-height:1.6;margin-top:2px}
`;

const patientMeta = (patient = {}) =>
  [
    patient.age ? `${patient.age} yrs` : null,
    patient.sex || null,
    patient.fileNo ? `File No. ${patient.fileNo}` : null,
    patient.healthId ? `Health ID ${patient.healthId}` : null,
    patient.address || null,
  ]
    .filter(Boolean)
    .join(" · ");

export function buildMedicalCertificateHtml(data = {}) {
  const { certificate = {}, patient = {}, doctor = {} } = data;
  const hospital = normalizeHospital(data.rx_footer?.hospital);
  const credentials = [
    doctor.qualification,
    doctor.designation,
    doctor.registrationNumber ? `Reg. No. ${doctor.registrationNumber}` : null,
  ]
    .filter(Boolean)
    .map((line) => escape(line))
    .join("<br>");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Medical certificate</title>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=DM+Mono:wght@400;500&family=Outfit:wght@300;400;500;600;700&display=swap" rel="stylesheet">
<style>${LETTERHEAD_CSS}${CERTIFICATE_CSS}</style>
</head>
<body>
<div class="rx-page">
  ${letterheadHtml(escape(doctor.name || "Doctor"), credentials || escape(hospital.name), data.rx_logo, hospital)}

  <div class="mc-body">
    <div class="mc-meta">
      <span>Certificate No. ${escape(certificate.number || "")}</span>
      <span>Date of issue: ${escape(certificateDay(certificate.issuedOn))}</span>
    </div>

    <div class="mc-title">${escape(certificate.title || "")}</div>

    <div class="mc-patient">
      <div class="mc-patient-name">${escape(patient.name || "")}</div>
      <div class="mc-patient-meta">${escape(patientMeta(patient))}</div>
    </div>

    <div class="mc-text">${escape(certificate.body || "")}</div>

    <div class="mc-sign">
      <div class="mc-sign-box">
        <div class="mc-sign-name">${escape(doctor.name || "Doctor")}</div>
        <div class="mc-sign-cred">${credentials}</div>
        <div class="mc-sign-cred">Signature &amp; stamp</div>
      </div>
    </div>
  </div>
</div>
</body>
</html>`;
}

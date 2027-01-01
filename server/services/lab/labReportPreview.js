import { publicSiteUrl } from "../patientApp/reportLinks.js";
import { normalizeLabReportLayout } from "../../../shared/labReportLayout.js";
import { renderLabReportPdf } from "./labReportLayout.js";
import { labReportImages } from "./labReportSettings.js";

const chemistry = (title) => [{ category: true, department: "Biochemistry", title }];
const SUGAR = chemistry("Blood Sugar");
const KIDNEY = chemistry("Renal Function Test (RFT)");
const CREATININE = [...KIDNEY, { category: false, department: null, title: "SERUM CREATININE" }];

const SAMPLE = {
  patient: {
    name: "SAMPLE PATIENT",
    ageSex: "54 Years / Male",
    referrer: "DR. SAMPLE DOCTOR",
    uhid: "SAMPLE-0001",
    healthId: "SAMPLE-HID-1",
  },
  details: {
    caseNo: "SAMPLE01",
    bloodGroup: "B+",
    phone: "00000 00000",
    address: "Sample address, Mohali",
  },
  dates: {
    registered: "2026-01-15T03:30:00Z",
    collected: "2026-01-15T03:45:00Z",
    received: "2026-01-15T04:05:00Z",
    reported: "2026-01-15T06:30:00Z",
    saved: "2026-01-15T06:20:00Z",
  },
  sections: [
    {
      groupName: "HbA1c",
      rows: [
        { name: "HbA1c", result: "7.4", unit: "%", refRange: "4.0 - 5.6", flag: "H" },
        { name: "Estimated average glucose", result: "166", unit: "mg/dL", refRange: "", flag: "" },
      ],
    },
    {
      groupName: "Lipid Profile",
      rows: [
        { name: "Total cholesterol", result: "182", unit: "mg/dL", refRange: "< 200", flag: "" },
        { name: "Triglycerides", result: "168", unit: "mg/dL", refRange: "< 150", flag: "H" },
        { name: "HDL cholesterol", result: "36", unit: "mg/dL", refRange: "> 40", flag: "L" },
        { name: "LDL cholesterol", result: "98", unit: "mg/dL", refRange: "< 100", flag: "" },
      ],
    },
    {
      groupName: "General Health Check-up",
      rows: [
        { name: "Fasting sugar", result: "92", unit: "mg/dL", refRange: "70 - 110", flag: "" },
        { name: "Uric acid", result: "6", unit: "mg/dL", refRange: "3.5 - 7.3", flag: "" },
        { name: "Creatinine", result: "1.4", unit: "mg/dL", refRange: "0.7 - 1.2", flag: "H" },
      ].map((row, place) => ({ ...row, place, headings: [SUGAR, KIDNEY, CREATININE][place] })),
    },
  ],
};

export async function labReportPreviewPdf(layout) {
  return renderLabReportPdf({
    ...SAMPLE,
    layout: normalizeLabReportLayout(layout),
    images: await labReportImages(),
    qrUrl: `${publicSiteUrl()}/app`,
    signed: true,
  });
}

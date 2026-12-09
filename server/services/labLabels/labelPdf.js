import PDFDocument from "pdfkit";
import bwipjs from "bwip-js";
import { LABEL_FIELD } from "../../../shared/labLabels.js";

const POINTS_PER_MM = 72 / 25.4;
const MARGIN_MM = 1.5;
const BARCODE_SHARE = 0.38;
const MIN_FONT = 5;
const LINE_GAP = 1.12;
const FONT = "Helvetica-Bold";
const ELLIPSIS = "…";

const twoDigits = (n) => String(n).padStart(2, "0");

function indiaDateTime(value) {
  if (!value) return null;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })
      .formatToParts(new Date(value))
      .map((part) => [part.type, part.value]),
  );
  return `${parts.day}/${parts.month}/${parts.year} ${twoDigits(parts.hour)}:${parts.minute} ${parts.dayPeriod.toUpperCase()}`;
}

function ageSex(patient, fields) {
  const bits = [];
  if (fields.has(LABEL_FIELD.AGE) && patient.age !== null && patient.age !== undefined) {
    bits.push(`${patient.age} Years`);
  }
  if (fields.has(LABEL_FIELD.SEX) && patient.sex) bits.push(patient.sex.charAt(0).toUpperCase());
  return bits.length ? `(${bits.join("/")})` : "";
}

export function labelLines({ sample, patient, context, fields: fieldList, printedAt }) {
  const fields = new Set(fieldList);
  const lines = [];
  const push = (key, text) => text && lines.push({ key, text: String(text) });
  for (const key of fieldList) {
    if (key === LABEL_FIELD.CASE_NO) {
      push(key, `${fields.has(LABEL_FIELD.CASE_NO_LABEL) ? "Case No: " : ""}${sample.accessionNo}`);
    } else if (key === LABEL_FIELD.PATIENT_NAME) {
      push(key, [patient.name, ageSex(patient, fields)].filter(Boolean).join(" "));
    } else if (
      (key === LABEL_FIELD.AGE || key === LABEL_FIELD.SEX) &&
      !fields.has(LABEL_FIELD.PATIENT_NAME)
    ) {
      if (!lines.some((line) => line.key === "age_sex")) push("age_sex", ageSex(patient, fields));
    } else if (key === LABEL_FIELD.MOBILE) {
      push(key, patient.phone && `Mob: ${patient.phone}`);
    } else if (key === LABEL_FIELD.COLLECTED_AT) {
      push(key, indiaDateTime(sample.firstPrintedAt || printedAt));
    } else if (key === LABEL_FIELD.PRINTED_AT) {
      push(key, `Printed: ${indiaDateTime(printedAt)}`);
    } else if (key === LABEL_FIELD.REFERRAL_DOCTOR) {
      push(key, context.referralDoctor && `Ref: ${context.referralDoctor}`);
    } else if (key === LABEL_FIELD.CONSULTANT) {
      push(key, context.consultant && `Dr: ${context.consultant}`);
    } else if (key === LABEL_FIELD.UHID) {
      push(key, patient.fileNo && `UHID: ${patient.fileNo}`);
    } else if (key === LABEL_FIELD.HEALTH_ID) {
      push(key, patient.healthId && `Health ID: ${patient.healthId}`);
    } else if (key === LABEL_FIELD.TOKEN_NO) {
      push(key, context.tokenNo && `Token: ${context.tokenNo}`);
    } else if (key === LABEL_FIELD.SAMPLE_TYPE) {
      push(key, sample.sampleType.name.toUpperCase());
    } else if (key === LABEL_FIELD.TUBE_TESTS) {
      push(key, sample.tests.join(", "));
    } else if (key === LABEL_FIELD.ALL_TESTS) {
      push(key, context.allTests.join(", "));
    }
  }
  return lines;
}

const barcodePng = (text) =>
  bwipjs.toBuffer({
    bcid: "code128",
    text,
    scale: 4,
    height: 12,
    includetext: false,
    paddingwidth: 0,
    paddingheight: 0,
  });

function fitText(doc, text, width, size) {
  let fontSize = size;
  doc.font(FONT).fontSize(fontSize);
  while (fontSize > MIN_FONT && doc.widthOfString(text) > width) {
    fontSize -= 0.25;
    doc.fontSize(fontSize);
  }
  if (doc.widthOfString(text) <= width) return { text, fontSize };
  let cut = text;
  while (cut.length > 1 && doc.widthOfString(`${cut}${ELLIPSIS}`) > width) cut = cut.slice(0, -1);
  return { text: `${cut}${ELLIPSIS}`, fontSize };
}

function drawLabel(doc, { lines, barcode, settings }) {
  const pageWidth = settings.widthMm * POINTS_PER_MM;
  const pageHeight = settings.heightMm * POINTS_PER_MM;
  const margin = MARGIN_MM * POINTS_PER_MM;
  const width = pageWidth - margin * 2;
  let y = margin;
  if (barcode) {
    const barcodeHeight = (pageHeight - margin * 2) * BARCODE_SHARE;
    doc.image(barcode, margin + width * 0.05, y, { width: width * 0.9, height: barcodeHeight });
    y += barcodeHeight + margin * 0.6;
  }
  const room = pageHeight - margin - y;
  let size = settings.fontSize;
  while (size > MIN_FONT && lines.length * size * LINE_GAP > room) size -= 0.25;
  const fitting = Math.max(1, Math.floor(room / (size * LINE_GAP)));
  for (const line of lines.slice(0, fitting)) {
    const fitted = fitText(doc, line.text, width, size);
    doc.font(FONT).fontSize(fitted.fontSize).text(fitted.text, margin, y, {
      width,
      lineBreak: false,
    });
    y += size * LINE_GAP;
  }
}

export async function renderLabelPdf({ settings, sheet, copiesById, printedAt = new Date() }) {
  const size = [settings.widthMm * POINTS_PER_MM, settings.heightMm * POINTS_PER_MM];
  const doc = new PDFDocument({
    size,
    margin: 0,
    autoFirstPage: false,
    info: { Title: "Sample labels" },
  });
  const chunks = [];
  doc.on("data", (chunk) => chunks.push(chunk));
  const done = new Promise((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const withBarcode = settings.fields.includes(LABEL_FIELD.BARCODE);
  for (const sample of sheet.samples) {
    const barcode = withBarcode ? await barcodePng(sample.accessionNo) : null;
    const lines = labelLines({
      sample,
      patient: sheet.patient,
      context: sheet.context,
      fields: settings.fields,
      printedAt,
    });
    const copies = copiesById.get(sample.id) || 1;
    for (let copy = 0; copy < copies; copy += 1) {
      doc.addPage({ size, margin: 0 });
      drawLabel(doc, { lines, barcode, settings });
    }
  }
  doc.end();
  return done;
}

export const previewSheet = (settings = {}) => ({
  samples: [
    {
      id: "preview",
      accessionNo: `${settings.floorCasePrefix || "L"}00001-W`,
      sampleType: { name: "Whole Blood EDTA", suffix: "W" },
      tests: ["HBA1C", "CBC"],
      firstPrintedAt: new Date().toISOString(),
    },
  ],
  patient: {
    name: "Sample Patient",
    age: 43,
    sex: "Male",
    fileNo: "P_000000",
    healthId: "000000",
    phone: "9800000000",
  },
  context: {
    tokenNo: 12,
    consultant: "Dr. Consultant",
    referralDoctor: "Dr. Referrer",
    allTests: ["HBA1C", "CBC", "LIPID PROFILE"],
  },
});

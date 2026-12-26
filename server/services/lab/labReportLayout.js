import bwipjs from "bwip-js";
import PDFDocument from "pdfkit";
import {
  DEFAULT_LAB_BAND_COLOR,
  DEFAULT_LAB_REPORT_LAYOUT,
  labPatientField,
} from "../../../shared/labReportLayout.js";
import { rxBandColors } from "../../../shared/rxLetterhead.js";

const PAGE = { width: 595.28, height: 841.89 };
const M_LEFT = 36;
const M_RIGHT = PAGE.width - 36;
const WIDTH = M_RIGHT - M_LEFT;
const POINTS_PER_MM = 72 / 25.4;
const INK = "#1a1a1a";
const MUTED = "#555555";
const LOGO_HEIGHT = 46;
const LOGO_MAX_WIDTH = 110;
const HEADER_TOP = 30;
const FOOTER_BOTTOM = 24;
const SIGNATURE_HEIGHT = 40;
const SIGNATURE_WIDTH = 140;
const SIGNATURE_X = [M_LEFT, M_RIGHT - SIGNATURE_WIDTH];
const QR_QUIET = 6;
const QR_CAPTION_WIDTH = 150;
const DATE_FIELDS = ["registered", "collected", "received", "reported"];

const REPLACED = { "≥": ">=", "≤": "<=", μ: "µ", "−": "-", "\u00a0": " ", "\u202f": " " };
const printable = (text) => String(text ?? "").replace(/[≥≤μ−\u00a0\u202f]/g, (c) => REPLACED[c]);

const IST_PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

export function istDateTime(raw) {
  if (!raw) return "";
  const d = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw).slice(0, 16);
  const p = Object.fromEntries(IST_PARTS.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute} ${String(p.dayPeriod).toUpperCase()}`;
}

const imageBuffer = (dataUri) => {
  const [, base64] = String(dataUri || "").split(";base64,");
  return base64 ? Buffer.from(base64, "base64") : null;
};

const qrPng = (text) =>
  bwipjs.toBuffer({ bcid: "qrcode", text, eclevel: "M", scale: 6, paddingwidth: 0 });

function write(doc, text, x, y, { font = "Helvetica", size = 9, color = INK, ...options } = {}) {
  doc.font(font).fontSize(size).fillColor(color).text(printable(text), x, y, options);
  return doc.y;
}

function heightOf(doc, text, { font = "Helvetica", size = 9, ...options }) {
  if (!text) return 0;
  return doc.font(font).fontSize(size).heightOfString(printable(text), options);
}

function rule(doc, y, color, width) {
  doc.strokeColor(color).lineWidth(width).moveTo(M_LEFT, y).lineTo(M_RIGHT, y).stroke();
}

function headerLines(header, band) {
  const contact = [header.phone, header.email, header.website].filter(Boolean).join("  |  ");
  return [
    header.showName && {
      text: header.name,
      font: "Helvetica-Bold",
      size: 16,
      color: band.ink,
    },
    header.tagline && { text: header.tagline, size: 9.5, color: band.ink },
    ...header.address.split("\n").map((text) => ({ text, size: 8.5, color: band.soft })),
    { text: contact, size: 8.5, color: band.soft },
    header.registration && { text: header.registration, size: 8, color: band.soft },
  ].filter((line) => line && line.text.trim());
}

const solid = (color, background) => {
  const alpha = /rgba\((\d+),(\d+),(\d+),([\d.]+)\)/.exec(color);
  if (!alpha) return color;
  const base = [1, 3, 5].map((at) => parseInt(background.slice(at, at + 2), 16));
  const mixed = base.map((b, i) =>
    Math.round(Number(alpha[i + 1]) * alpha[4] + b * (1 - alpha[4])),
  );
  return `#${mixed.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
};

function bandInk(color) {
  const band = rxBandColors(color);
  return { ink: solid(band.ink, color), soft: solid(band.soft, color) };
}

function drawQr(doc, qr, x, y) {
  doc.rect(x, y, qr.box, qr.box).fill("#FFFFFF");
  doc.image(qr.png, x + QR_QUIET, y + QR_QUIET, { width: qr.size, height: qr.size });
}

function drawLetterhead(doc, ctx) {
  const { header, results } = ctx.layout;
  const lines = headerLines(header, bandInk(header.color));
  const logo = header.showLogo ? ctx.logo : null;
  const accreditation = header.showAccreditation ? ctx.accreditation : null;
  const qr = ctx.layout.qr.position === "header" ? ctx.qr : null;

  let left = M_LEFT;
  if (logo) left += Math.min(LOGO_MAX_WIDTH, (logo.width / logo.height) * LOGO_HEIGHT) + 10;
  let right = M_RIGHT;
  const qrX = right - (qr?.box ?? 0);
  if (qr) right = qrX - 10;
  const accreditationWidth = accreditation
    ? Math.min(LOGO_MAX_WIDTH, (accreditation.width / accreditation.height) * LOGO_HEIGHT)
    : 0;
  const accreditationX = right - accreditationWidth;
  if (accreditation) right = accreditationX - 10;

  const width = right - left;
  const textHeight = lines.reduce(
    (sum, line) => sum + heightOf(doc, line.text, { ...line, width }),
    0,
  );
  const bodyHeight = Math.max(textHeight, logo || accreditation ? LOGO_HEIGHT : 0, qr?.box ?? 0);
  const bottom = HEADER_TOP + bodyHeight + 8;
  if (!ctx.letterhead) {
    if (qr) drawQr(doc, qr, qrX, HEADER_TOP);
    return bottom + 12;
  }

  if (header.color !== DEFAULT_LAB_BAND_COLOR) {
    doc.rect(0, 0, PAGE.width, bottom).fill(header.color);
  }
  if (logo) doc.image(logo, M_LEFT, HEADER_TOP, { fit: [LOGO_MAX_WIDTH, LOGO_HEIGHT] });
  if (accreditation) {
    doc.image(accreditation, accreditationX, HEADER_TOP, {
      fit: [accreditationWidth, LOGO_HEIGHT],
    });
  }
  if (qr) drawQr(doc, qr, qrX, HEADER_TOP);
  let y = HEADER_TOP;
  for (const { text, ...style } of lines) y = write(doc, text, left, y, { ...style, width });
  rule(doc, bottom, results.accentColor, 1.5);
  return bottom + 12;
}

function drawPatientBlock(doc, ctx, top) {
  const cells = ctx.layout.patientFields
    .filter((field) => field.show)
    .map(({ key }) => ({
      label: labPatientField(key).print,
      value: DATE_FIELDS.includes(key) ? istDateTime(ctx.dates[key]) : ctx.patient[key],
      font: key === "name" || key === "referrer" ? "Helvetica-Bold" : "Helvetica",
    }));
  const half = Math.ceil(cells.length / 2);
  const columns = [
    { x: M_LEFT, labelWidth: 72, width: 240 },
    { x: 362, labelWidth: 78, width: M_RIGHT - 362 - 78 },
  ];
  let y = top;
  for (let row = 0; row < half; row++) {
    let height = 13;
    [cells[row], cells[half + row]].forEach((cell, index) => {
      if (!cell) return;
      const { x, labelWidth, width } = columns[index];
      const value = cell.value || "—";
      write(doc, cell.label, x, y, { font: "Helvetica-Bold", size: 8.5, lineBreak: false });
      write(doc, value, x + labelWidth, y, { font: cell.font, size: 8.5, width });
      height = Math.max(height, heightOf(doc, value, { font: cell.font, size: 8.5, width }) + 3);
    });
    y += height;
  }
  return y + 6;
}

function columnsFor({ showUnit, showRange }) {
  const shown = [
    { key: "test", share: 205 },
    { key: "result", share: 110 },
    showUnit && { key: "unit", share: 88 },
    showRange && { key: "range", share: 120 },
  ].filter(Boolean);
  const total = shown.reduce((sum, column) => sum + column.share, 0);
  let x = M_LEFT + 6;
  return Object.fromEntries(
    shown.map(({ key, share }) => {
      const span = ((WIDTH - 6) * share) / total;
      const column = { x, width: span - 10 };
      x += span;
      return [key, column];
    }),
  );
}

function drawTableHead(doc, ctx, top) {
  const { results } = ctx.layout;
  const title = ctx.amended ? `${results.title} (Amended)` : results.title;
  let y = write(doc, title, M_LEFT, top, {
    font: "Helvetica-Bold",
    size: 12,
    width: WIDTH,
    align: "center",
  });
  y += 6;
  rule(doc, y, "#333333", 1);
  y += 5;
  const labels = {
    test: results.testLabel,
    result: results.resultLabel,
    unit: results.unitLabel,
    range: results.rangeLabel,
  };
  let bottom = y + 10;
  for (const [key, column] of Object.entries(ctx.columns)) {
    if (!labels[key]) continue;
    const end = write(doc, labels[key], column.x, y, {
      font: "Helvetica-Bold",
      size: 8.5,
      width: column.width,
    });
    bottom = Math.max(bottom, end);
  }
  rule(doc, bottom + 3, "#333333", 0.5);
  return bottom + 10;
}

const groupStyle = (ctx) => ({
  font: "Helvetica-Bold",
  size: ctx.layout.results.fontSize + 0.5,
  width: WIDTH,
  align: "center",
});

const rowCells = (row, ctx) => {
  const size = ctx.layout.results.fontSize;
  const flagged = ctx.layout.results.highlightAbnormal && (row.flag === "H" || row.flag === "L");
  return [
    { key: "test", text: row.name, size },
    { key: "result", text: row.result, size, font: flagged ? "Helvetica-Bold" : "Helvetica" },
    { key: "unit", text: row.unit, size },
    { key: "range", text: row.refRange, size: size - 0.5 },
  ].filter((cell) => ctx.columns[cell.key] && cell.text);
};

function rowHeight(doc, row, ctx) {
  const heights = rowCells(row, ctx).map(({ key, text, ...style }) =>
    heightOf(doc, text, { ...style, width: ctx.columns[key].width }),
  );
  return Math.max(ctx.layout.results.fontSize + 7, Math.max(0, ...heights) + 6);
}

function drawRow(doc, row, ctx, y) {
  for (const { key, text, ...style } of rowCells(row, ctx)) {
    write(doc, text, ctx.columns[key].x, y, { ...style, width: ctx.columns[key].width });
  }
  if (ctx.layout.results.highlightAbnormal && row.flag) {
    write(doc, row.flag, ctx.columns.result.x - ctx.layout.results.fontSize - 3, y, {
      font: "Helvetica-Bold",
      size: ctx.layout.results.fontSize,
      lineBreak: false,
    });
  }
}

function drawWatermark(doc, text) {
  doc.save();
  doc.rotate(-40, { origin: [PAGE.width / 2, PAGE.height / 2] });
  doc.font("Helvetica-Bold").fontSize(54).fillColor("#000000").fillOpacity(0.07);
  doc.text(text, 0, PAGE.height / 2 - 30, { width: PAGE.width, align: "center", lineBreak: false });
  doc.restore();
  doc.fillOpacity(1);
}

function footerPlan(doc, ctx) {
  const { footer } = ctx.layout;
  const width = WIDTH - 90;
  const lines = [
    footer.note,
    [footer.appLine, footer.storeLine].filter(Boolean).join("  |  "),
    ctx.footerNote,
  ]
    .filter(Boolean)
    .map((text) => ({ text, size: 7.5, width }));
  const height = Math.max(
    12,
    lines.reduce((sum, { text, ...style }) => sum + heightOf(doc, text, style) + 2, 0),
  );
  return { lines, top: PAGE.height - FOOTER_BOTTOM - height - 6 };
}

function drawFooters(doc, ctx) {
  const { footer, results } = ctx.layout;
  const banded = footer.color !== DEFAULT_LAB_BAND_COLOR;
  const color = banded ? bandInk(footer.color).ink : MUTED;
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const { top, lines } = ctx.footerPlan;
    if (banded) doc.rect(0, top, PAGE.width, PAGE.height - top).fill(footer.color);
    rule(doc, top, results.accentColor, 1);
    let y = top + 6;
    for (const { text, ...style } of lines) {
      y = write(doc, text, M_LEFT, y, { ...style, color }) + 2;
    }
    if (footer.showPageNumbers) {
      write(doc, `Page ${i - range.start + 1} of ${range.count}`, M_RIGHT - 80, top + 6, {
        size: 7.5,
        color,
        width: 80,
        align: "right",
        lineBreak: false,
      });
    }
  }
}

function approverBlock({ approver, signatureImage, signatureText }) {
  return {
    x: SIGNATURE_X[1],
    image: null,
    signLine: signatureImage,
    lines: signatureText
      ? [
          { text: approver, font: "Helvetica-Bold", size: 9 },
          { text: "Approved this report", size: 8 },
        ]
      : [],
  };
}

function signatureBlocks(ctx) {
  if (!ctx.signed || !ctx.layout.showSignatures) return [];
  if (ctx.approver && !ctx.layout.signatories.some((person) => person.name))
    return [approverBlock(ctx)];
  return ctx.layout.signatories
    .map((person, index) => ({
      x: SIGNATURE_X[index],
      image: ctx.signatureImage ? ctx.signatures[index] : null,
      lines: [
        { text: person.name, font: "Helvetica-Bold", size: 9 },
        { text: person.qualification, size: 8 },
        { text: person.registration && `Reg. No. ${person.registration}`, size: 8 },
      ].filter((line) => line.text),
    }))
    .filter((block) => block.lines.length)
    .map((block) => ({ ...block, lines: ctx.signatureText ? block.lines : [] }));
}

function closingPlan(doc, ctx) {
  const blocks = signatureBlocks(ctx);
  const qr = ctx.layout.qr.position === "end" ? ctx.qr : null;
  const caption = {
    text: ctx.layout.qr.caption,
    size: 8,
    color: MUTED,
    width: QR_CAPTION_WIDTH,
    align: "center",
  };
  const qrHeight = qr ? qr.box + heightOf(doc, caption.text, caption) : 0;
  const signatureHeight = Math.max(
    0,
    ...blocks.map(({ lines }) =>
      lines.reduce(
        (sum, { text, ...style }) =>
          sum + heightOf(doc, text, { ...style, width: SIGNATURE_WIDTH }),
        SIGNATURE_HEIGHT + 4,
      ),
    ),
  );
  const besideHeight = Math.max(signatureHeight, qrHeight);
  const endHeight = ctx.layout.footer.endText ? 28 : 0;
  return {
    blocks,
    qr,
    caption,
    height: endHeight + (besideHeight ? besideHeight + 14 : 0),
    endHeight,
  };
}

function drawClosing(doc, ctx, plan, top) {
  let y = top;
  if (plan.endHeight) {
    write(doc, ctx.layout.footer.endText, M_LEFT, y + 10, {
      font: "Helvetica-Bold",
      size: 9.5,
      width: WIDTH,
      align: "center",
    });
    y += plan.endHeight;
  }
  y += 10;
  if (plan.qr) {
    const { text, ...style } = plan.caption;
    drawQr(doc, plan.qr, (PAGE.width - plan.qr.box) / 2, y);
    write(doc, text, (PAGE.width - QR_CAPTION_WIDTH) / 2, y + plan.qr.box, style);
  }
  plan.blocks.forEach((block) => {
    const { x } = block;
    if (block.image) {
      doc.image(block.image, x, y, {
        fit: [SIGNATURE_WIDTH, SIGNATURE_HEIGHT],
        align: "center",
        valign: "bottom",
      });
    }
    if (block.signLine) {
      const lineAt = y + SIGNATURE_HEIGHT;
      doc.strokeColor(MUTED).lineWidth(0.5);
      doc
        .moveTo(x, lineAt)
        .lineTo(x + SIGNATURE_WIDTH, lineAt)
        .stroke();
    }
    let lineY = y + SIGNATURE_HEIGHT + 4;
    for (const { text, ...style } of block.lines) {
      lineY = write(doc, text, x, lineY, {
        ...style,
        width: SIGNATURE_WIDTH,
        align: "center",
      });
    }
  });
}

const opened = (doc, dataUri) => {
  const buffer = imageBuffer(dataUri);
  return buffer ? doc.openImage(buffer) : null;
};

async function qrFor(layout, url) {
  if (!url || !layout.qr.show) return null;
  const size = layout.qr.sizeMm * POINTS_PER_MM;
  return { png: await qrPng(url), size, box: size + QR_QUIET * 2 };
}

export async function renderLabReportPdf({
  patient,
  dates = {},
  sections,
  layout = DEFAULT_LAB_REPORT_LAYOUT,
  images = {},
  qrUrl = null,
  signed = false,
  amended = false,
  watermark = null,
  footerNote = null,
  letterhead = true,
  signatureImage = true,
  signatureText = true,
  sectionLines = false,
  approver = null,
}) {
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 0, bottom: 0, left: M_LEFT, right: PAGE.width - M_RIGHT },
    bufferPages: true,
    info: { Title: `${patient.name || "Patient"} - Lab report`, Author: layout.header.name },
  });
  const chunks = [];
  doc.on("data", (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const ctx = {
    patient,
    dates,
    layout,
    signed,
    amended,
    footerNote,
    letterhead,
    signatureImage,
    signatureText,
    approver,
    columns: columnsFor(layout.results),
    qr: await qrFor(layout, qrUrl),
    logo: opened(doc, images.logo),
    accreditation: opened(doc, images.accreditation),
    signatures: (images.signatures || []).map((signature) => opened(doc, signature)),
  };
  ctx.footerPlan = footerPlan(doc, ctx);
  const contentBottom = ctx.footerPlan.top - 8;

  const startPage = () => {
    if (watermark) drawWatermark(doc, watermark);
    return drawTableHead(doc, ctx, drawPatientBlock(doc, ctx, drawLetterhead(doc, ctx)));
  };
  const drawGroup = (name, y) => (name ? write(doc, name, M_LEFT, y, groupStyle(ctx)) + 5 : y);
  const groupHeight = (name) => (name ? heightOf(doc, name, groupStyle(ctx)) + 5 : 0);

  let y = startPage();
  sections.forEach(({ groupName, rows }, index) => {
    const opening = groupHeight(groupName) + (rows[0] ? rowHeight(doc, rows[0], ctx) : 0);
    if (index > 0 && (layout.results.newPagePerPanel || y + 8 + opening > contentBottom)) {
      doc.addPage();
      y = startPage();
    } else if (index > 0) {
      y += 8;
    }
    y = drawGroup(groupName, y);
    for (const row of rows) {
      const height = rowHeight(doc, row, ctx);
      if (y + height > contentBottom) {
        doc.addPage();
        y = drawGroup(groupName && `${groupName} (contd.)`, startPage());
      }
      drawRow(doc, row, ctx, y);
      y += height;
    }
    if (sectionLines) {
      rule(doc, y, "#999999", 0.5);
      y += 4;
    }
  });

  const closing = closingPlan(doc, ctx);
  if (y + closing.height > contentBottom) {
    doc.addPage();
    y = startPage();
  }
  drawClosing(doc, ctx, closing, y);

  drawFooters(doc, ctx);
  doc.end();
  return done;
}

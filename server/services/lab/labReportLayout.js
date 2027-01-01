import PDFDocument from "pdfkit";
import {
  DEFAULT_LAB_BAND_COLOR,
  DEFAULT_LAB_REPORT_LAYOUT,
  labPatientField,
} from "../../../shared/labReportLayout.js";
import { rxBandColors } from "../../../shared/rxLetterhead.js";
import {
  BODY,
  BOLD,
  MUTED,
  PAGE,
  barcodePng,
  heightOf,
  openImage,
  qrPng,
  rule,
  useFontFamily,
  widthOf,
  write,
} from "./labReportDraw.js";
import { rowsBySubcategory } from "../../../shared/labHeadings.js";
import { formatDate, formatDateTime } from "../../../shared/dateFormat.js";

const POINTS_PER_MM = 72 / 25.4;
const POINTS_PER_INCH = 72;
const POINTS_PER_LOGO_UNIT = 4 / 3;
const PAD = 5;
const SUBHEADING_INDENT = 8;
const DIVIDER_HEIGHT = 12;
const BAND = { pad: 3, opacity: 0.07 };
const HEADER_GAP = 3;
const PATIENT_SIZE = 9;
const PATIENT_ROW = 12.4;
const BARCODE = { width: 100, height: 20 };
const SIGNATURE_HEIGHT = 40;
const SIGNATURE_WIDTH = 140;
const QR_QUIET = 6;
const QR_CAPTION_WIDTH = 150;
const WATERMARK = { size: 54, width: 560, angle: -50, opacity: 0.12 };
const DATE_FIELDS = ["registered", "collected", "received", "reported", "saved", "printed"];

export function istDateTime(raw, showTime = true) {
  if (!raw) return "";
  const d = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw).slice(0, showTime ? 16 : 10);
  if (!showTime) return formatDate(d);
  const [day, time] = formatDateTime(d).split(", ");
  return `${day} ${time.toUpperCase()}`;
}

function headerLines(header, band) {
  const contact = [header.phone, header.email, header.website].filter(Boolean).join("  |  ");
  return [
    header.showName && {
      text: header.name,
      font: BOLD,
      size: 17.5,
      color: band.ink,
    },
    header.tagline && { text: header.tagline, size: 10, color: band.ink },
    ...header.address.split("\n").map((text) => ({ text, size: 10, color: band.soft })),
    { text: contact, size: 10, color: band.soft },
    header.registration && { text: header.registration, size: 9, color: band.soft },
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

const fitted = (image, box) => Math.min(box.width, (image.width / image.height) * box.height);

function drawLetterhead(doc, ctx) {
  const { frame } = ctx;
  const { header, margins, patientBlock, results } = ctx.layout;
  const lines = headerLines(header, bandInk(header.color));
  const logo = header.showLogo ? ctx.logo : null;
  const accreditation = header.showAccreditation ? ctx.accreditation : null;
  const qr = ctx.layout.qr.position === "header" ? ctx.qr : null;
  const box = {
    width: header.logoWidth * POINTS_PER_LOGO_UNIT,
    height: header.logoHeight * POINTS_PER_LOGO_UNIT,
  };
  const top = frame.top + HEADER_GAP;

  const logoX = frame.left + PAD;
  const left = logo ? logoX + box.width + 9 : logoX;
  let right = frame.right - PAD;
  const qrX = right - (qr?.box ?? 0);
  if (qr) right = qrX - 10;
  const accreditationWidth = accreditation ? fitted(accreditation, box) : 0;
  const accreditationX = right - accreditationWidth;
  if (accreditation) right = accreditationX - 10;

  const width = right - left;
  const textHeight = lines.reduce(
    (sum, line) => sum + heightOf(doc, line.text, { ...line, width }),
    0,
  );
  const bodyHeight = Math.max(textHeight, logo || accreditation ? box.height : 0, qr?.box ?? 0);
  const bottom = top + bodyHeight + 8;
  if (!ctx.letterhead) {
    if (qr) drawQr(doc, qr, qrX, top);
    if (margins.keepHeaderSpace) return bottom + 4;
    return qr ? top + qr.box + 4 : frame.top;
  }

  if (header.color !== DEFAULT_LAB_BAND_COLOR) {
    doc.rect(0, 0, PAGE.width, bottom).fill(header.color);
  }
  if (logo) {
    doc.image(logo, logoX, top, { fit: [box.width, box.height], align: "center" });
  }
  if (accreditation) {
    doc.image(accreditation, accreditationX, top, { fit: [accreditationWidth, box.height] });
  }
  if (qr) drawQr(doc, qr, qrX, top);
  let y = top;
  for (const { text, ...style } of lines) y = write(doc, text, left, y, { ...style, width });
  if (["none", "below"].includes(patientBlock.border)) {
    rule(doc, frame, bottom, results.accentColor);
  }
  return bottom + 4;
}

const patientValue = (key, ctx) => {
  if (!DATE_FIELDS.includes(key)) return ctx.patient[key];
  const at = key === "printed" ? ctx.printedAt : ctx.dates[key];
  return istDateTime(at, ctx.layout.patientBlock.showTime);
};

const patientCells = (ctx, keys) =>
  keys.map((key) => ({
    label: labPatientField(key).print,
    value: patientValue(key, ctx) || "—",
    font: key === "name" || key === "referrer" ? BOLD : BODY,
  }));

function drawPatientColumn(doc, cells, { x, width }) {
  const labelStyle = { font: BOLD, size: PATIENT_SIZE };
  const labelWidth = Math.max(0, ...cells.map(({ label }) => widthOf(doc, label, labelStyle))) + 8;
  return cells.map(({ label, value, font }) => {
    const style = { font, size: PATIENT_SIZE, width: width - labelWidth };
    return {
      height: Math.max(PATIENT_ROW, heightOf(doc, value, style) + 1.9),
      draw: (y) => {
        write(doc, label, x, y, { ...labelStyle, lineBreak: false });
        write(doc, value, x + labelWidth, y, style);
      },
    };
  });
}

function drawPatientBorder(doc, { frame, layout }, top, bottom) {
  const { border } = layout.patientBlock;
  const color = layout.results.accentColor;
  if (border === "box") {
    doc.strokeColor(color).lineWidth(1);
    doc.rect(frame.left, top, frame.width, bottom - top).stroke();
  }
  if (border === "lines" || border === "above") rule(doc, frame, top, color);
  if (border === "lines" || border === "below") rule(doc, frame, bottom, color);
}

function drawPatientBlock(doc, ctx, start, firstPage) {
  const { frame } = ctx;
  const { patientBlock, patientFields } = ctx.layout;
  const full = firstPage || patientBlock.showOnEveryPage;
  const shown = full
    ? patientFields.filter((field) => field.show).map((field) => field.key)
    : ["name", "uhid"];
  const cells = patientCells(ctx, shown);
  const half = Math.ceil(cells.length / 2);
  const split = frame.left + frame.width * 0.66;
  const columns = [
    drawPatientColumn(doc, cells.slice(0, half), {
      x: frame.left + PAD,
      width: split - frame.left - PAD - 10,
    }),
    drawPatientColumn(doc, cells.slice(half), { x: split, width: frame.right - PAD - split }),
  ];
  const top = start + patientBlock.marginTop * POINTS_PER_INCH;
  let y = top + 4;
  if (full && ctx.barcode) {
    doc.image(ctx.barcode, frame.right - PAD - BARCODE.width, y, BARCODE);
    y += BARCODE.height + 2;
  }
  for (let row = 0; row < half; row++) {
    const pair = columns.map((column) => column[row]).filter(Boolean);
    pair.forEach((cell) => cell.draw(y));
    y += Math.max(...pair.map((cell) => cell.height));
  }
  const bottom = y + 2;
  drawPatientBorder(doc, ctx, top, bottom);
  return bottom + patientBlock.marginBottom * POINTS_PER_INCH + 10;
}

function columnsFor({ showUnit, showRange }, frame) {
  const shown = [
    { key: "test", share: 40 },
    { key: "result", share: 20 },
    showUnit && { key: "unit", share: 20 },
    showRange && { key: "range", share: 20 },
  ].filter(Boolean);
  const total = shown.reduce((sum, column) => sum + column.share, 0);
  let x = frame.left + PAD;
  return Object.fromEntries(
    shown.map(({ key, share }) => {
      const span = ((frame.width - PAD) * share) / total;
      const column = { x, width: span - PAD * 2 };
      x += span;
      return [key, column];
    }),
  );
}

function drawTableHead(doc, ctx, top) {
  const { frame } = ctx;
  const { results } = ctx.layout;
  const title = ctx.amended ? `${results.title} (Amended)` : results.title;
  let y = write(doc, title, frame.left, top, {
    font: BOLD,
    size: 12,
    width: frame.width,
    align: "center",
  });
  y += 7;
  rule(doc, frame, y);
  y += 3;
  const labels = {
    test: results.testLabel,
    result: results.resultLabel,
    unit: results.unitLabel,
    range: results.rangeLabel,
  };
  let bottom = y + 11;
  for (const [key, column] of Object.entries(ctx.columns)) {
    if (!labels[key]) continue;
    const end = write(doc, labels[key], column.x, y, {
      font: BOLD,
      size: results.fontSize,
      width: column.width + PAD * 2,
    });
    bottom = Math.max(bottom, end);
  }
  rule(doc, frame, bottom + 2);
  return bottom + 5;
}

const groupStyle = ({ layout, frame }) => ({
  font: BOLD,
  size: layout.results.fontSize,
  width: frame.width - PAD * 2,
  align: layout.results.centerName ? "center" : "left",
});

const isSameHeading = (a, b) => a?.title === b?.title && a?.department === b?.department;

const categoryOf = (row) => row?.headings?.find((heading) => heading.category);

const startsCategory = (row, previous) =>
  Boolean(previous) && !isSameHeading(categoryOf(row), categoryOf(previous));

function headingLines(row, previous, ctx, { repeat = false } = {}) {
  const { fontSize, nameTop, nameBottom } = ctx.layout.results;
  const headings = row.headings || [];
  const before = previous?.headings || [];
  const changed = headings.findIndex((heading, at) => !isSameHeading(heading, before[at]));
  const kept = changed < 0 ? headings.length : changed;
  const titled = (heading, at) =>
    repeat && at < kept ? `${heading.title} (contd.)` : heading.title;
  const department = repeat ? null : categoryOf(previous)?.department;
  return headings.flatMap((heading, at) => {
    if (!repeat && at < kept) return [];
    if (!heading.category)
      return [
        {
          text: titled(heading, at),
          font: BOLD,
          size: fontSize,
          width: ctx.frame.width - PAD * 2,
          before: 2,
          after: 5,
        },
      ];
    return [
      heading.department &&
        heading.department !== department && {
          ...groupStyle(ctx),
          text: heading.department,
          size: fontSize + 1.5,
          before: 0,
          after: 4,
        },
      {
        ...groupStyle(ctx),
        text: titled(heading, at),
        band: true,
        before: nameTop + BAND.pad,
        after: BAND.pad + 5 + nameBottom,
      },
    ].filter(Boolean);
  });
}

const headingsHeight = (doc, lines) =>
  lines.reduce(
    (sum, { text, before, after, band: _band, ...style }) =>
      sum + before + heightOf(doc, text, style) + after,
    0,
  );

function drawBand(doc, { frame }, top, height) {
  doc.save();
  doc.fillOpacity(BAND.opacity);
  doc.rect(frame.left, top - BAND.pad, frame.width, height + BAND.pad * 2).fill("#000000");
  doc.restore();
  doc.fillOpacity(1);
}

const drawHeadings = (doc, lines, ctx, top) =>
  lines.reduce((y, { text, before, after, band, ...style }) => {
    if (band) drawBand(doc, ctx, y + before, heightOf(doc, text, style));
    return write(doc, text, ctx.frame.left + PAD, y + before, style) + after;
  }, top);

const rowIndent = (row, { rowLeft }) =>
  rowLeft + (row.headings || []).filter((heading) => !heading.category).length * SUBHEADING_INDENT;

const flagStyle = (row, { highlightAbnormal, highColor, lowColor }) => {
  if (!highlightAbnormal || (row.flag !== "H" && row.flag !== "L")) return null;
  return { font: BOLD, color: row.flag === "H" ? highColor : lowColor };
};

const rowCells = (row, { layout, columns }) => {
  const { results } = layout;
  const size = results.fontSize;
  const flagged = flagStyle(row, results);
  const test = {
    x: columns.test.x + rowIndent(row, results),
    width: columns.test.width - rowIndent(row, results),
  };
  return [
    {
      key: "test",
      text: row.name,
      size,
      ...test,
      font: flagged && results.boldAbnormalName ? BOLD : BODY,
    },
    { key: "result", text: row.result, size, ...flagged },
    { key: "unit", text: row.unit, size },
    { key: "range", text: row.refRange, size },
  ]
    .filter((cell) => columns[cell.key] && cell.text)
    .map(({ key, ...cell }) => ({ ...columns[key], ...cell }));
};

function rowHeight(doc, row, ctx) {
  const { fontSize, rowTop, rowBottom } = ctx.layout.results;
  const heights = rowCells(row, ctx).map(({ text, x: _x, ...style }) => heightOf(doc, text, style));
  return Math.max(fontSize * 1.17, ...heights) + 5 + rowTop + rowBottom;
}

function drawRow(doc, row, ctx, top) {
  const { results } = ctx.layout;
  const y = top + results.rowTop;
  for (const { text, x, ...style } of rowCells(row, ctx)) write(doc, text, x, y, style);
  const flagged = flagStyle(row, results);
  if (!flagged) return;
  write(doc, row.flag, ctx.columns.result.x - results.fontSize - 1, y, {
    ...flagged,
    size: results.fontSize,
    lineBreak: false,
  });
}

function drawWatermark(doc, text) {
  const wanted = widthOf(doc, text, { font: BOLD, size: WATERMARK.size });
  const size = WATERMARK.size * Math.min(1, WATERMARK.width / wanted);
  const width = widthOf(doc, text, { font: BOLD, size });
  doc.save();
  doc.rotate(WATERMARK.angle, { origin: [PAGE.width / 2, PAGE.height / 2] });
  doc.fillColor("#000000").fillOpacity(WATERMARK.opacity);
  doc.text(text, (PAGE.width - width) / 2, (PAGE.height - size) / 2, { lineBreak: false });
  doc.restore();
  doc.fillOpacity(1);
}

function footerPlan(doc, ctx) {
  const { footer } = ctx.layout;
  const width = ctx.frame.width - PAD * 2 - 80;
  const lines = [
    footer.note,
    [footer.appLine, footer.storeLine].filter(Boolean).join("  |  "),
    ctx.footerNote,
  ]
    .filter(Boolean)
    .map((text) => ({ text, size: 8, width }));
  const height = Math.max(
    footer.showPageNumbers ? 12 : 0,
    lines.reduce((sum, { text, ...style }) => sum + heightOf(doc, text, style) + 2, 0),
  );
  const blocks = signatureBlocks(ctx);
  const qr = ctx.layout.qr.position === "footer" ? ctx.qr : null;
  const besideHeight = Math.max(signatureHeight(doc, blocks), qrHeight(doc, ctx, qr));
  const approvalHeight = besideHeight ? besideHeight + 6 : 0;
  return {
    lines,
    blocks,
    qr,
    approvalHeight,
    top: ctx.frame.bottom - height - approvalHeight - 6,
  };
}

function drawFooters(doc, ctx) {
  const { frame } = ctx;
  const { footer, results, signaturePlacement } = ctx.layout;
  const banded = footer.color !== DEFAULT_LAB_BAND_COLOR;
  const color = banded ? bandInk(footer.color).ink : MUTED;
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const { top, lines, blocks, qr, approvalHeight } = ctx.footerPlan;
    const textTop = top + approvalHeight + 6;
    if (banded) doc.rect(0, textTop - 3, PAGE.width, PAGE.height - textTop + 3).fill(footer.color);
    if (footer.showLine) rule(doc, frame, top, results.accentColor);
    const lastPage = i === range.start + range.count - 1;
    if (lastPage || signaturePlacement === "everyPage") drawSignatures(doc, blocks, top + 4);
    drawCenteredQr(doc, ctx, qr, top + 4);
    let y = textTop;
    for (const { text, ...style } of lines) {
      y = write(doc, text, frame.left + PAD, y, { ...style, color }) + 2;
    }
    if (footer.showPageNumbers) {
      write(doc, `Page ${i - range.start + 1} of ${range.count}`, frame.right - PAD - 80, textTop, {
        size: 8,
        color,
        width: 80,
        align: "right",
        lineBreak: false,
      });
    }
  }
}

const signatureX = ({ left, right }) => [left + PAD, right - PAD - SIGNATURE_WIDTH];

function approverBlock({ approver, signatureImage, signatureText, frame }) {
  return {
    x: signatureX(frame)[1],
    image: null,
    signLine: signatureImage,
    lines: signatureText
      ? [
          { text: approver, font: BOLD, size: 9 },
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
      x: signatureX(ctx.frame)[index],
      image: ctx.signatureImage ? ctx.signatures[index] : null,
      lines: [
        { text: person.name, font: BOLD, size: 9 },
        { text: person.qualification, size: 8 },
        { text: person.registration && `Reg. No. ${person.registration}`, size: 8 },
      ].filter((line) => line.text),
    }))
    .filter((block) => block.lines.length)
    .map((block) => ({ ...block, lines: ctx.signatureText ? block.lines : [] }));
}

const signatureHeight = (doc, blocks) =>
  Math.max(
    0,
    ...blocks.map(({ lines }) =>
      lines.reduce(
        (sum, { text, ...style }) =>
          sum + heightOf(doc, text, { ...style, width: SIGNATURE_WIDTH }),
        SIGNATURE_HEIGHT + 4,
      ),
    ),
  );

function drawSignatures(doc, blocks, y) {
  for (const { x, image, signLine, lines } of blocks) {
    if (image) {
      doc.image(image, x, y, {
        fit: [SIGNATURE_WIDTH, SIGNATURE_HEIGHT],
        align: "center",
        valign: "bottom",
      });
    }
    if (signLine) {
      rule(doc, { left: x, right: x + SIGNATURE_WIDTH }, y + SIGNATURE_HEIGHT, MUTED, 0.5);
    }
    let lineY = y + SIGNATURE_HEIGHT + 4;
    for (const { text, ...style } of lines) {
      lineY = write(doc, text, x, lineY, { ...style, width: SIGNATURE_WIDTH, align: "center" });
    }
  }
}

const qrCaption = ({ layout }) => ({
  text: layout.qr.caption,
  size: 8,
  color: MUTED,
  width: QR_CAPTION_WIDTH,
  align: "center",
});

function qrHeight(doc, ctx, qr) {
  if (!qr) return 0;
  const { text, ...style } = qrCaption(ctx);
  return qr.box + heightOf(doc, text, style);
}

function drawCenteredQr(doc, ctx, qr, y) {
  if (!qr) return;
  const { text, ...style } = qrCaption(ctx);
  const center = (ctx.frame.left + ctx.frame.right) / 2;
  drawQr(doc, qr, center - qr.box / 2, y);
  if (text) write(doc, text, center - QR_CAPTION_WIDTH / 2, y + qr.box, style);
}

const END_TEXT_HEIGHT = 28;

function drawEndText(doc, { layout, frame }, top) {
  write(doc, layout.footer.endText, frame.left, top + 10, {
    font: BOLD,
    size: 11,
    width: frame.width,
    align: "center",
  });
}

function frameFor({ margins }, letterhead) {
  const set = letterhead ? margins.withLetterhead : margins.withoutLetterhead;
  const left = set.left * POINTS_PER_INCH;
  const right = PAGE.width - set.right * POINTS_PER_INCH;
  return {
    left,
    right,
    width: right - left,
    top: set.top * POINTS_PER_INCH,
    bottom: PAGE.height - set.bottom * POINTS_PER_INCH,
  };
}

async function qrFor(layout, url) {
  if (!url || !layout.qr.show) return null;
  const size = layout.qr.sizeMm * POINTS_PER_MM;
  return { png: await qrPng(url), size, box: size + QR_QUIET * 2 };
}

export async function renderLabReportPdf({
  patient,
  details = {},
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
  approver = null,
}) {
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 0, bottom: 0, left: 0, right: 0 },
    bufferPages: true,
    info: { Title: `${patient.name || "Patient"} - Lab report`, Author: layout.header.name },
  });
  const chunks = [];
  doc.on("data", (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  useFontFamily(doc, layout.results.fontFamily);
  const frame = frameFor(layout, letterhead);
  const ctx = {
    frame,
    patient: { ...details, ...patient },
    printedAt: new Date(),
    dates,
    layout,
    signed,
    amended,
    footerNote,
    letterhead,
    signatureImage,
    signatureText,
    approver,
    columns: columnsFor(layout.results, frame),
    qr: await qrFor(layout, qrUrl),
    barcode:
      layout.patientBlock.showBarcode && details.caseNo
        ? doc.openImage(await barcodePng(details.caseNo))
        : null,
    logo: openImage(doc, images.logo),
    accreditation: openImage(doc, images.accreditation),
    signatures: (images.signatures || []).map((signature) => openImage(doc, signature)),
  };
  ctx.footerPlan = footerPlan(doc, ctx);
  const contentBottom = ctx.footerPlan.top - 8;

  const {
    newPagePerPanel,
    lineBelowReport,
    showSubcategories,
    lineBelowSubcategory,
    nameTop,
    nameBottom,
  } = layout.results;
  const mark = watermark || layout.results.watermark;

  const startPage = (firstPage = false) => {
    if (mark) drawWatermark(doc, mark);
    const header = drawLetterhead(doc, ctx);
    return drawTableHead(doc, ctx, drawPatientBlock(doc, ctx, header, firstPage));
  };
  const drawGroup = (name, y) =>
    name ? write(doc, name, frame.left + PAD, y + nameTop, groupStyle(ctx)) + 6 + nameBottom : y;
  const groupHeight = (name) =>
    name ? heightOf(doc, name, groupStyle(ctx)) + 6 + nameTop + nameBottom : 0;

  let y = startPage(true);
  sections.forEach(({ groupName, rows: saved }, index) => {
    const rows = rowsBySubcategory(saved, showSubcategories);
    const opening =
      groupHeight(groupName) +
      (rows[0]
        ? headingsHeight(doc, headingLines(rows[0], null, ctx)) + rowHeight(doc, rows[0], ctx)
        : 0);
    if (index > 0 && (newPagePerPanel || y + 8 + opening > contentBottom)) {
      doc.addPage();
      y = startPage();
    } else if (index > 0) {
      y += 8;
    }
    y = drawGroup(groupName, y);
    rows.forEach((row, at) => {
      const previous = rows[at - 1];
      const divided = lineBelowSubcategory && startsCategory(row, previous);
      const height = rowHeight(doc, row, ctx);
      let headings = headingLines(row, previous, ctx);
      const needed = headingsHeight(doc, headings) + (divided ? DIVIDER_HEIGHT : 0) + height;
      const breaks = y + needed > contentBottom;
      if (divided) {
        rule(doc, frame, y + 4);
        y += DIVIDER_HEIGHT;
      }
      if (breaks) {
        doc.addPage();
        y = drawGroup(groupName && `${groupName} (contd.)`, startPage());
        headings = headingLines(row, previous, ctx, { repeat: true });
      }
      y = drawHeadings(doc, headings, ctx, y);
      drawRow(doc, row, ctx, y);
      y += height;
    });
    if (lineBelowReport || (lineBelowSubcategory && rows.some(categoryOf))) {
      y += 4;
      rule(doc, frame, y);
    }
  });

  if (layout.footer.endText) {
    if (y + END_TEXT_HEIGHT > contentBottom) {
      doc.addPage();
      y = startPage();
    }
    drawEndText(doc, ctx, y);
  }

  drawFooters(doc, ctx);
  doc.end();
  return done;
}

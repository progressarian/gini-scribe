import { readFileSync } from "node:fs";
import bwipjs from "bwip-js";

export const PAGE = { width: 595.28, height: 841.89 };
export const INK = "#1a1a1a";
export const MUTED = "#555555";
export const BODY = "LabBody";
export const BOLD = "LabBold";

const fontFile = (name) =>
  readFileSync(new URL(`../../templates/assets/fonts/${name}.ttf`, import.meta.url));

const FONTS = {
  roboto: { [BODY]: fontFile("Roboto-Regular"), [BOLD]: fontFile("Roboto-Bold") },
  helvetica: { [BODY]: "Helvetica", [BOLD]: "Helvetica-Bold" },
};

export function useFontFamily(doc, family) {
  for (const [name, source] of Object.entries(FONTS[family] || FONTS.roboto))
    doc.registerFont(name, source);
}

const REPLACED = { "≥": ">=", "≤": "<=", μ: "µ", "−": "-", "\u00a0": " ", "\u202f": " " };
const printable = (text) => String(text ?? "").replace(/[≥≤μ−\u00a0\u202f]/g, (c) => REPLACED[c]);

export function write(doc, text, x, y, { font = BODY, size = 9, color = INK, ...options } = {}) {
  doc.font(font).fontSize(size).fillColor(color).text(printable(text), x, y, options);
  return doc.y;
}

export function heightOf(doc, text, { font = BODY, size = 9, color: _color, ...options }) {
  if (!text) return 0;
  return doc.font(font).fontSize(size).heightOfString(printable(text), options);
}

export const widthOf = (doc, text, { font = BODY, size = 9 } = {}) =>
  doc.font(font).fontSize(size).widthOfString(printable(text));

export function rule(doc, frame, y, color = INK, width = 1) {
  doc.strokeColor(color).lineWidth(width).moveTo(frame.left, y).lineTo(frame.right, y).stroke();
}

export const qrPng = (text) =>
  bwipjs.toBuffer({ bcid: "qrcode", text, eclevel: "M", scale: 6, paddingwidth: 0 });

export const barcodePng = (text) =>
  bwipjs.toBuffer({ bcid: "code128", text, scale: 3, height: 8, includetext: false });

export function openImage(doc, dataUri) {
  const [, base64] = String(dataUri || "").split(";base64,");
  return base64 ? doc.openImage(Buffer.from(base64, "base64")) : null;
}

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export const REPORT_FILES = `application/pdf,image/jpeg,image/png,.docx,${DOCX}`;

export const MAX_REPORT_BYTES = 5 * 1024 * 1024;

const TYPE_BY_EXTENSION = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  docx: DOCX,
};

const extensionOf = (name) => {
  const parts = String(name || "")
    .toLowerCase()
    .split(".");
  return parts.length > 1 ? parts.pop() : "";
};

const typeByName = (name, type) =>
  extensionOf(name)
    ? TYPE_BY_EXTENSION[extensionOf(name)] || null
    : Object.values(TYPE_BY_EXTENSION).find((known) => known === type) || null;

export function reportFileProblem({ name, type, size }) {
  if (!typeByName(name, type)) return `${name || "This file"} is not a PDF, DOCX, JPG or PNG`;
  if (size > MAX_REPORT_BYTES) return "Report is larger than 5 MB";
  return null;
}

const startsWith = (bytes, signature) => signature.every((byte, i) => bytes[i] === byte);

const PDF_HEADER_WINDOW = 1024;

export function reportTypeOf(bytes, name, type) {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return "image/png";
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]))
    return typeByName(name, type) === DOCX ? DOCX : null;
  const head = String.fromCharCode(...bytes.subarray(0, PDF_HEADER_WINDOW));
  return head.includes("%PDF-") ? "application/pdf" : null;
}

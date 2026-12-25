import { stripPageFurniture } from "../healthray/parser.js";

const HEADER_LINES = 8;
const PERSON_RE = /^[ \t]*([^\n(]+?)\s*\(\s*(\d{1,3})\s*Y[^/)\n]*\/\s*([MF])[a-z]*\s*\)/im;
const DATE_RE =
  /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ \t]+(\d{1,2}):(\d{2})(?:[ \t]*(AM|PM))?)?/i;
const FILE_NO_RE = /\(\s*([A-Z][A-Z0-9]*_\d+)\s*\)/i;
const PHONE_RE = /(?:\+?91[\s-]*)?\b([6-9]\d{9})\b/;
const DOCTOR_RE = /\bDr\.?[ \t]+\w+(?:[ \t]+\w+){0,3}/i;

const pad = (n) => String(n).padStart(2, "0");

function isoDate(match) {
  if (!match) return null;
  const [day, month, year] = match.slice(1, 4).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const real = date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real ? `${year}-${pad(month)}-${pad(day)}` : null;
}

function clockTime(match) {
  if (!match?.[4]) return null;
  const meridiem = match[6]?.toUpperCase();
  let hour = Number(match[4]);
  if (meridiem === "PM" && hour < 12) hour += 12;
  if (meridiem === "AM" && hour === 12) hour = 0;
  return hour < 24 && Number(match[5]) < 60 ? `${pad(hour)}:${match[5]}` : null;
}

export function splitPrescription(text) {
  const lines = String(text).trim().split(/\r?\n/);
  const head = lines.slice(0, HEADER_LINES).join("\n");
  const person = PERSON_RE.exec(head);
  const date = DATE_RE.exec(head);
  const fileNo = FILE_NO_RE.exec(head);
  const phone = PHONE_RE.exec(head);
  const doctor = DOCTOR_RE.exec(head);

  let body = head;
  for (const match of [person, person && date, fileNo, phone]) {
    if (match) body = body.replace(match[0], "");
  }
  const note = stripPageFurniture([body, ...lines.slice(HEADER_LINES)].join("\n"));

  return {
    header: {
      name: person?.[1].trim() ?? null,
      age: person ? Number(person[2]) : null,
      sex: person ? (person[3].toUpperCase() === "F" ? "Female" : "Male") : null,
      file_no: fileNo?.[1].toUpperCase() ?? null,
      phone: phone?.[1] ?? null,
      doctor_name: doctor?.[0].trim() ?? null,
      visit_date: isoDate(date),
      time: clockTime(date),
    },
    note: note
      .split("\n")
      .map((line) => line.trimEnd())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  };
}

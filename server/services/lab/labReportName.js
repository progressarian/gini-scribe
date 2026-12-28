import { LAB_PRINT_COPY_SOURCE } from "../../../shared/labReportLayout.js";

const NAME_MAX = 190;

const dayText = (day) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

export function printCopyName({ patient, reportDate }, tests, note = "") {
  const who = `${patient.name}${patient.uhid ? ` (${patient.uhid})` : ""}`.slice(0, 90);
  const day = `${reportDate ? ` - ${dayText(reportDate)}` : ""}${note ? ` - ${note}` : ""}`;
  const room = NAME_MAX - who.length - day.length - 3;
  const list = tests.join(", ");
  const names = list.length > room ? `${list.slice(0, room - 3).trimEnd()}...` : list;
  return `${who} - ${names}${day}`;
}

export const pdfNameOf = (name) => `${name.replace(/[\\/:*?"<>|]+/g, "-")}.pdf`;

const testNames = (sections) => [
  ...new Set(sections.flatMap(({ groupName, rows }) => groupName || rows.map((r) => r.name))),
];

export const issuedReportName = ({ patient, reportDate, sections, amended }) =>
  printCopyName({ patient, reportDate }, testNames(sections), amended ? "Amended" : "");

export function patientTitleOf({ title, source, snapshot }) {
  if (snapshot?.sections)
    return `${snapshot.amended ? "Amended lab report" : "Lab report"} — ${testNames(snapshot.sections).join(", ")}`;
  return source === LAB_PRINT_COPY_SOURCE ? "Lab report" : title;
}

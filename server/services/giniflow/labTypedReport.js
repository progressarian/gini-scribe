import pool from "../../config/db.js";
import { MASKED_VALUE } from "../../../shared/labBridge.js";
import { labPrintSettings, layoutForPrint } from "../../../shared/labReportLayout.js";
import { reportLinkUrl } from "../patientApp/reportLinks.js";
import { reportDataFor, reportFileName } from "../lab/labReportData.js";
import { currentIssuedReport, issuedReportFile, liveQrOf } from "../lab/labReportIssue.js";
import { renderLabReportPdf } from "../lab/labReportLayout.js";
import { rowCount, printedSections } from "../lab/labSharedRows.js";
import { rowsBySubcategory } from "../../../shared/labHeadings.js";
import { sortByMachine } from "../lab/labMachineOrder.js";
import { getPrintDefaults } from "../lab/labPrintDefaults.js";
import { getLabReportLayout, labReportDesign } from "../lab/labReportSettings.js";
import { orderedGroups, sameField, testIdFinder, unapprovedValues } from "./labResultDrafts.js";
import { formatDateTime } from "../../../shared/dateFormat.js";

const WATERMARK = "Provisional Report";
const PREVIEW_MARK = "Preview";
const PREVIEW_LINK = "preview";
const PART_NOTE = "Selected tests only. This is not the full report.";
const OTHER_VALUES = "Other values";

const bad = (message, status) => Object.assign(new Error(message), { status });

const FLAG_LETTER = { H: "H", HH: "H", L: "L", LL: "L" };

const titleOf = (section) => section.groupName || OTHER_VALUES;

function withWaiting(sections, { draft, waiting, groups }) {
  const testIdOf = testIdFinder(groups);
  const panelOf = (value) =>
    value.panelName ||
    groups.find((group) =>
      group.params.some((param) =>
        sameField(param, { testId: value.testId, testName: value.testName }),
      ),
    )?.test ||
    "";
  const cleared = new Set(draft?.clearedIds || []);
  const byPanel = new Map(
    sections.map(({ groupName, rows }) => [groupName, rows.filter((row) => !cleared.has(row.id))]),
  );
  for (const value of waiting) {
    const panelName = panelOf(value);
    const row = {
      name: value.testName,
      result: value.text ?? String(value.value ?? value.valueText ?? ""),
      unit: value.unit || "",
      refRange: value.refRange || "",
      flag: FLAG_LETTER[value.flag] || "",
    };
    let placed = false;
    for (const [panel, rows] of byPanel) {
      const at = rows.findIndex((item) =>
        sameField(
          { testId: testIdOf(item.name, panel), testName: item.name, panelName: panel },
          { testId: value.testId, testName: row.name, panelName },
        ),
      );
      if (at < 0) continue;
      rows[at] = row;
      placed = true;
      break;
    }
    if (!placed) byPanel.set(panelName, [...(byPanel.get(panelName) || []), row]);
  }
  return [...byPanel.entries()]
    .filter(([, rows]) => rows.length)
    .map(([groupName, rows]) => ({ groupName, rows }));
}

async function reportVersions(target, db) {
  const data = await reportDataFor(target, db);
  const [issued, { draft, machine, typed }, groups] = await Promise.all([
    data.fingerprint ? currentIssuedReport(target, data.fingerprint, db) : null,
    unapprovedValues(target, db),
    orderedGroups(target, db),
  ]);
  const optional = groups.flatMap((group) => group.params).filter((p) => p.required === false);
  const isSkipped = (result) =>
    MASKED_VALUE.test(result.text) && optional.some((param) => sameField(param, result));
  const waiting = [...machine.filter((result) => !isSkipped(result)), ...typed];
  const pending = { draft, waiting, groups };
  const sorted = (sections) =>
    sortByMachine(printedSections(sections, groups), (section) => section.groupName, db);
  const approved = {
    issued,
    issuable: Boolean(data.issuable && data.fingerprint),
    sections: await sorted(issued ? issued.snapshot.sections : data.sections),
  };
  const all =
    waiting.length || draft?.clearedIds.length
      ? { issued: null, sections: await sorted(withWaiting(data.sections, pending)) }
      : approved;
  return {
    data,
    all,
    approved,
    waiting: { issued: null, sections: await sorted(withWaiting([], pending)) },
  };
}

const pickedFrom = (sections, tests) => {
  if (!tests) return sections;
  const picked = [...new Set(tests)]
    .map((test) => sections.find((section) => titleOf(section) === test))
    .filter(Boolean);
  if (!picked.length) throw bad("Pick at least one test to print", 400);
  return picked;
};

const resultNames = (section, { showSubcategories }) => [
  ...new Set(rowsBySubcategory(section.rows, showSubcategories).map((row) => row.name.trim())),
];

function withoutResults(sections, leaveOut) {
  if (!leaveOut.length) return sections;
  const kept = sections
    .map((section) => {
      const names = new Set(
        leaveOut.filter(({ test }) => test === titleOf(section)).map(({ result }) => result),
      );
      const rows = section.rows.filter((row) => !names.has(row.name.trim()));
      return rows.length === section.rows.length ? section : { ...section, rows };
    })
    .filter(({ rows }) => rows.length);
  if (!kept.length) throw bad("Pick at least one result to print", 400);
  return kept;
}

const nowText = () => formatDateTime(new Date());

const footerNoteFor = ({ part, issued, finalBy, signed, settings, printedBy }) =>
  [
    part && PART_NOTE,
    signed && settings.finalBy && finalBy && `Final by: ${finalBy}`,
    settings.printedBy && printedBy && `Printed by: ${printedBy}, ${nowText()}`,
    !issued &&
      !signed &&
      `Generated ${nowText()} from values entered at the lab. Not valid until verified and signed.`,
  ]
    .filter(Boolean)
    .join("  |  ") || null;

const hasSubcategories = (sections) =>
  sections.some(({ rows }) => rows.some((row) => row.headings?.length));

const isStoredCopy = (picked, sections, settings, defaults) =>
  !(settings.subcategories && hasSubcategories(sections)) &&
  picked.length === sections.length &&
  picked.every((section, index) => section === sections[index]) &&
  JSON.stringify(settings) === JSON.stringify(defaults);

async function typedReport(
  target,
  { tests = null, settings = null, printedBy = null, values = null, leaveOut = [] },
  db,
) {
  const versions = await reportVersions(target, db);
  const { data } = versions;
  const { issued, issuable, sections } =
    versions[values || (versions.approved.issued ? "approved" : "all")];
  if (!sections.length)
    throw bad("No values have been saved yet — save the results before printing", 409);
  const filename = reportFileName(data.patient);
  const final = Boolean(issued);
  const chosenTests = pickedFrom(sections, tests);
  const picked = withoutResults(chosenTests, leaveOut);
  const { referrer } = data.patient;
  const storedIsFull =
    issued &&
    rowCount(issued.snapshot.sections) === rowCount(sections) &&
    (issued.snapshot.patient.referrer || "") === referrer;
  if (storedIsFull && !tests && !settings)
    return { pdf: await issuedReportFile(issued), filename, final };
  const { layout, images } = await labReportDesign(db);
  const defaults = labPrintSettings(layout);
  const chosen = { ...defaults, ...settings };
  const hasSignatory = layout.signatories.some((person) => person.name);
  const addsSignature = !hasSignatory && (chosen.signature || chosen.signedBy);
  if (storedIsFull && !addsSignature && isStoredCopy(picked, sections, chosen, defaults)) {
    const pdf = await issuedReportFile(issued).catch(() => null);
    if (pdf) return { pdf, filename, final };
  }
  const previewing = !issued && issuable && Boolean(settings);
  const signed = Boolean(issued) || previewing;
  const qrToken = previewing
    ? (await liveQrOf(target, db)) || PREVIEW_LINK
    : (issued?.qr_token ?? null);
  const approver = issued ? issued.verified_by_name : printedBy;
  const pdf = await renderLabReportPdf({
    ...(issued ? issued.snapshot : data),
    ...(issued ? { patient: { ...issued.snapshot.patient, referrer } } : {}),
    details: data.details,
    layout: layoutForPrint(layout, chosen),
    images,
    sections: picked,
    qrUrl: qrToken ? reportLinkUrl(qrToken) : null,
    signed,
    watermark: issued ? null : signed ? PREVIEW_MARK : WATERMARK,
    letterhead: chosen.letterhead,
    signatureImage: chosen.signature,
    signatureText: chosen.signedBy,
    approver,
    footerNote: footerNoteFor({
      part: rowCount(picked) < rowCount(sections) || values === "waiting",
      issued,
      finalBy: approver,
      signed,
      settings: chosen,
      printedBy,
    }),
  });
  return { pdf, filename, final };
}

export const typedOrderReport = (orderId, options = {}, db = pool) =>
  typedReport({ orderId }, options, db);

export const typedCaseReport = (caseNo, options = {}, db = pool) =>
  typedReport({ caseNo }, options, db);

export async function printChoices(target, db = pool) {
  const [{ data, ...versions }, layout] = await Promise.all([
    reportVersions(target, db),
    getLabReportLayout(db),
  ]);
  const [settings, { rows }] = await Promise.all([
    getPrintDefaults(db, layout),
    db.query(`SELECT phone FROM patients WHERE id = $1`, [data.patientId]),
  ]);
  const { issued } = versions.approved;
  return {
    values: Object.fromEntries(
      Object.entries(versions).map(([key, version]) => [
        key,
        {
          tests: version.sections.map(titleOf),
          signed: Boolean(version.issued),
          issuable: Boolean(version.issuable),
        },
      ]),
    ),
    results: Object.fromEntries(
      Object.entries(versions).map(([key, version]) => [
        key,
        Object.fromEntries(
          version.sections.map((section) => [
            titleOf(section),
            resultNames(section, layout.results),
          ]),
        ),
      ]),
    ),
    settings,
    hasSignatory: layout.signatories.some((person) => person.name),
    hasQr: issued ? Boolean(issued.qr_token) : layout.qr.show,
    documentId: issued?.document_id ?? null,
    phone: rows[0]?.phone ?? null,
  };
}

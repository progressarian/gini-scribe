const INT = "(\\d{1,9})";
const UUID = "([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})";

const PATIENT_SECTIONS = {
  labs: "labs",
  "lab-requests": "labs",
  vitals: "vitals",
  "health-logs": "vitals",
  imaging: "documents",
  medications: "medicines",
  collection: "medicines",
  "refill-requests": "medicines",
  "dose-change-requests": "medicines",
  messages: "messages",
  "genie-chat": "messages",
};

const HISTORY_SECTIONS = {
  bills: "billing",
  "pharmacy-bills": "billing",
  prescriptions: "medicines",
  "lab-reports": "labs",
  "other-reports": "documents",
};

const rule = (kind, section, path) => ({
  kind,
  section,
  pattern: new RegExp(`^/api/${path}(?:/([\\w.-]+))?(?:/|$)`, "i"),
});

const RULES = [
  rule("patient", (sub) => PATIENT_SECTIONS[sub] || "chart", `patients/${INT}`),
  rule("patient", (sub) => HISTORY_SECTIONS[sub] || "chart", `patient-history/${INT}`),
  rule("patient", "visit", `visit/${INT}`),
  rule("patient", "visit", `visit-notes/${INT}`),
  rule("patient", "documents", `registration-documents/${INT}`),
  rule("patient", "documents", `opd/patient-docs/${INT}`),
  rule("patient", "billing", `billing/patients/${INT}`),
  rule("patient", "medicines", `giniflow/stations/pharmacy/handover/${INT}`),
  rule("patient", "labs", `giniflow/stations/lab/history/patient/${INT}`),
  rule("document", "documents", `documents/${INT}`),
  rule("consultation", "consultation", `consultations/${INT}`),
  rule("lab_order", "labs", `giniflow/lab/${UUID}`),
  rule("bill", "billing", `billing/bills/${UUID}`),
  rule("flow_visit", "station", `flow/visits/${UUID}`),
  rule("giniflow_visit", "station", `giniflow/visits/${UUID}`),
  rule("giniflow_visit", "station", `giniflow/journey/${UUID}`),
  rule("giniflow_visit", "station", `giniflow/referrals/visit/${UUID}`),
  rule(
    "giniflow_visit",
    "station",
    `giniflow/stations/(?:doctor|mo|vitals|rx|pharmacy|lab-site)/${UUID}`,
  ),
];

export function accessTarget(path) {
  for (const { kind, section, pattern } of RULES) {
    const match = pattern.exec(path);
    if (!match) continue;
    return {
      kind,
      subject: match[1].toLowerCase(),
      section: typeof section === "function" ? section(match[2]?.toLowerCase()) : section,
    };
  }
  return null;
}

const EXPORT_PATH = /^\/api\/((?:[\w-]+\/)*(?:[\w-]*export[\w-]*|(?!template)[\w-]+)(?:\.xlsx)?)$/i;
const PATIENT_SEARCH_PATH =
  /^\/api\/(?:patients|patient-history\/search|giniflow\/stations\/lab\/history\/search)\/?$/i;
const IS_EXPORT = /export|\.xlsx$/i;

export function listTarget(path, query) {
  const exported = IS_EXPORT.test(path) && EXPORT_PATH.exec(path);
  if (exported) {
    const detail = exported[1].toLowerCase();
    return { kind: "list", subject: detail, section: "export", detail };
  }
  if (PATIENT_SEARCH_PATH.test(path) && String(query?.q || "").trim()) {
    return { kind: "list", subject: "patients", section: "search", detail: null };
  }
  return null;
}

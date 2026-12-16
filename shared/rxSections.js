export const RX_SECTIONS = [
  { id: "diagnosis", label: "Diagnosis" },
  { id: "history", label: "Clinical history & examination" },
  { id: "vitals", label: "Vitals" },
  { id: "complaints", label: "Complaints / Symptoms" },
  { id: "investigations", label: "Investigations ordered" },
  { id: "goals", label: "Goals for next visit" },
  { id: "medicines", label: "Medicines" },
  { id: "advice", label: "Advice" },
  { id: "nextVisit", label: "Referrals & tests for next visit" },
  { id: "trends", label: "Biomarker trends" },
  { id: "referral", label: "Referral note" },
  { id: "notes", label: "Notes" },
];

export const DEFAULT_RX_SECTION_ORDER = RX_SECTIONS.map((section) => section.id);

const KNOWN = new Set(DEFAULT_RX_SECTION_ORDER);

export function normalizeRxSectionOrder(order) {
  const chosen = [...new Set(Array.isArray(order) ? order : [])].filter((id) => KNOWN.has(id));
  const missing = DEFAULT_RX_SECTION_ORDER.filter((id) => !chosen.includes(id));
  return chosen.length ? [...chosen, ...missing] : DEFAULT_RX_SECTION_ORDER;
}

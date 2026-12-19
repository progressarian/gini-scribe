export const ACCESS_SECTIONS = [
  { value: "chart", label: "Patient chart" },
  { value: "visit", label: "Visit" },
  { value: "consultation", label: "Consultation" },
  { value: "documents", label: "Documents" },
  { value: "labs", label: "Lab results" },
  { value: "vitals", label: "Vitals" },
  { value: "medicines", label: "Medicines" },
  { value: "messages", label: "Messages" },
  { value: "station", label: "Gini Flow" },
  { value: "billing", label: "Billing" },
  { value: "search", label: "Patient search" },
  { value: "export", label: "Export" },
];

export const accessSectionLabel = (value) =>
  ACCESS_SECTIONS.find((s) => s.value === value)?.label || value;

export const CERTIFICATE_TYPES = [
  { value: "sick_leave", label: "Sick leave" },
  { value: "fitness", label: "Fitness to resume" },
  { value: "custom", label: "Custom" },
];
export const CERTIFICATE_TYPE_VALUES = CERTIFICATE_TYPES.map((t) => t.value);
export const CERTIFICATE_TITLE_MAX = 120;
export const CERTIFICATE_BODY_MAX = 4000;
export const CERTIFICATE_DIAGNOSIS_MAX = 500;

const BLANK = "________";

const CERTIFICATE_TITLES = {
  sick_leave: "Medical certificate — sick leave",
  fitness: "Medical fitness certificate",
  custom: "Medical certificate",
};

export const certificateNumber = (id, year) => `MC-${year}-${String(id).padStart(6, "0")}`;

export const certificateDay = (iso) =>
  iso
    ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
    : BLANK;

export const leaveDays = (fromDate, toDate) => {
  if (!fromDate || !toDate) return null;
  const days = Math.round((Date.parse(toDate) - Date.parse(fromDate)) / 86400000) + 1;
  return days > 0 ? days : null;
};

const patientPhrase = ({ name, age, sex, fileNo } = {}) =>
  [
    name || BLANK,
    age ? `${age} years` : null,
    sex ? String(sex).toLowerCase() : null,
    fileNo ? `File No. ${fileNo}` : null,
  ]
    .filter(Boolean)
    .join(", ");

export function certificateDraft(type, details = {}) {
  const { patient, diagnosis, visitDate, fromDate, toDate, resumeDate } = details;
  const title = CERTIFICATE_TITLES[type] || CERTIFICATE_TITLES.custom;
  if (type !== "sick_leave" && type !== "fitness") return { title, body: "" };

  const seen = `This is to certify that ${patientPhrase(patient)}, was examined by me on ${certificateDay(visitDate)}.`;
  const condition = String(diagnosis || "").trim();
  const diagnosed = condition ? `Diagnosis: ${condition.replace(/\.+$/, "")}.` : null;
  const days = leaveDays(fromDate, toDate);
  const advice =
    type === "sick_leave"
      ? `The patient is advised rest and leave from work from ${certificateDay(fromDate)} to ${certificateDay(toDate)}${days ? ` (${days} day${days === 1 ? "" : "s"})` : ""}.`
      : `The patient is medically fit to resume work from ${certificateDay(resumeDate)}.`;

  return { title, body: [seen, diagnosed, advice].filter(Boolean).join("\n\n") };
}

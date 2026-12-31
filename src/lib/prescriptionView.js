const SHOWN_CHART_CHANGES = ["paused", "stopped"];

const withTiming = (medicine) =>
  medicine.timing_categories?.length || medicine.timing_category
    ? medicine
    : { ...medicine, timing_category: medicine.timing || null };

const chartRow = (medicine) =>
  withTiming({
    ...medicine,
    medicine_name: medicine.medicine_name || medicine.name,
    reason: medicine.clinical_note,
    change_type: SHOWN_CHART_CHANGES.includes(medicine.change_type) ? medicine.change_type : null,
  });

export const prescribedRows = (prescription) =>
  prescription?.items?.length
    ? prescription.items.map(withTiming)
    : (prescription?.activeMedications || []).map(chartRow);

export const externalRows = (prescription) => (prescription?.external || []).map(chartRow);

const isTaken = (row) => row.change_type !== "stopped" && row.approval_status !== "pending";

export const takenMedicines = (prescription) => [
  ...prescribedRows(prescription)
    .filter(isTaken)
    .map((row) => ({ ...row, name: row.medicine_name })),
  ...externalRows(prescription).map((row) => ({
    ...row,
    name: row.medicine_name,
    med_group: "external",
  })),
];

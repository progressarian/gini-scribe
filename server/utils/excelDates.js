export const DATE_STYLE = { numFmt: "dd/mmm/yyyy", alignment: { horizontal: "left" } };

export const excelDay = (value) => {
  const day = String(value ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00:00Z`) : (value ?? null);
};

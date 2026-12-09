const SEPARATOR = "; ";

const partsOf = (remarks) =>
  String(remarks || "")
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);

const same = (a, b) => a.toLowerCase() === b.toLowerCase();

export const hasRemark = (remarks, preset) => partsOf(remarks).some((p) => same(p, preset));

export const toggleRemark = (remarks, preset) => {
  const parts = partsOf(remarks);
  const next = parts.some((p) => same(p, preset))
    ? parts.filter((p) => !same(p, preset))
    : [...parts, preset];
  return next.join(SEPARATOR);
};

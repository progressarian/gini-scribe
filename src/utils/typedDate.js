const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

const pad = (n) => String(n).padStart(2, "0");

const fullYear = (text) => {
  const year = Number(text);
  return text.length === 2 ? 2000 + year : year;
};

const monthOf = (text) => {
  if (/^\d+$/.test(text)) return Number(text);
  if (text.length < 3) return 0;
  return MONTHS.findIndex((name) => name.startsWith(text)) + 1;
};

const build = (year, month, day) => {
  if (!year || year < 1900 || year > 2200 || !month || !day) return null;
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  return `${year}-${pad(month)}-${pad(day)}`;
};

export function parseTypedDate(input) {
  const text = String(input ?? "")
    .trim()
    .toLowerCase()
    .replace(/,/g, " ");
  if (!text) return null;
  const iso = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (iso) return build(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const packed = text.match(/^(\d{2})(\d{2})(\d{4}|\d{2})$/);
  if (packed) return build(fullYear(packed[3]), Number(packed[2]), Number(packed[1]));
  const parts = text.split(/[\s/.-]+/).filter(Boolean);
  if (parts.length !== 3 || !/^\d{1,2}$/.test(parts[0]) || !/^(\d{2}|\d{4})$/.test(parts[2])) {
    return null;
  }
  return build(fullYear(parts[2]), monthOf(parts[1]), Number(parts[0]));
}

import { canonicalMedKey } from "./medName";

const keyOf = (item) =>
  String(item.pharmacy_match || item.medicine_name || "")
    .trim()
    .toUpperCase();

const isActive = (item) => item.change_type !== "stopped";

export const lineText = (item) =>
  [item.dose, item.frequency].filter(Boolean).join(", ") || "no dose written";

export const activeLineOf = (items, medicineName) => {
  const key = canonicalMedKey(medicineName);
  return key ? items.find((item) => isActive(item) && keyOf(item) === key) : undefined;
};

export const otherLineOf = (items, item) =>
  isActive(item)
    ? items.find((other) => other.id !== item.id && isActive(other) && keyOf(other) === keyOf(item))
    : undefined;

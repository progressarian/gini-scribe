import { findDrug } from "../../config/drugDatabase";
import { detectMedCategory } from "../../server-utils/medicationCategories";

export function autoDetectGroup(name) {
  const lower = (name || "").toLowerCase();
  const baseName = lower.replace(/\s*\(.*\)/, "").trim();
  const drug = findDrug(baseName) || findDrug(lower);
  return drug?.group || detectMedCategory({ name });
}

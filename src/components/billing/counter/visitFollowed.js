import { doctorLabel } from "../../../../shared/labOnly.js";

export function visitFollowedText(bill) {
  const doctor = doctorLabel(bill?.consultant?.name);
  if (bill?.visit_lab_only) return "Today's visit is now lab only.";
  if (bill?.visit_both)
    return `Today's visit is now Both: ${doctor || "the Chief"} first, then the second consultant.`;
  if (bill?.visit_adds_doctor)
    return bill.status === "final"
      ? "Both paid doctors will see this patient today."
      : `Another doctor is already paid today. ${doctor || "This doctor"} will see the patient too once this bill is final.`;
  if (bill?.visit_moved) return `Today's visit moved to ${doctor || "this doctor"} too.`;
  return null;
}

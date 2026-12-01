const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

const SUGGESTION_LABEL = {
  advice: "advice",
  treatment: "treatment",
  lifestyle: "lifestyle",
  goals: "goals",
};

export function unsentEntries({
  picked = [],
  proposal,
  tableUnsaved = false,
  historyUnsaved = false,
  unwrittenDiagnoses = [],
}) {
  const entries = [];
  if (picked.length)
    entries.push(`${plural(picked.length, "test")} selected but not ordered — press Confirm`);
  if (proposal?.medicineName?.trim())
    entries.push(
      `Medicine suggestion for ${proposal.medicineName.trim()} typed but not sent — press Suggest`,
    );
  if (tableUnsaved)
    entries.push("Vitals & biomarkers table has unsaved edits — press Save to include them");
  if (historyUnsaved)
    entries.push("Patient history typed but not saved — press Save history to keep it");
  if (unwrittenDiagnoses.length)
    entries.push(
      `On the record but not in the diagnosis text, so not printed: ${unwrittenDiagnoses.join(", ")}`,
    );
  return entries;
}

export function finalizeChecklist(check, { canFinalize = false, unsent = [] } = {}) {
  const blockers = [];
  const warnings = [...unsent];
  const gate = canFinalize ? blockers : warnings;

  if (!check.nextVisitDate) gate.push("Set the next visit");
  if (check.pending.rxProposals)
    gate.push(
      `${plural(check.pending.rxProposals, "suggestion")} to the doctor still open — withdraw it, or add the medicine to the prescription`,
    );
  if (check.pending.rxRows)
    warnings.push(
      `${plural(check.pending.rxRows, "medicine change")} awaiting approval — approved when you finalize`,
    );
  if (check.pending.suggestions.length)
    gate.push(
      `Suggestions still waiting for a decision: ${check.pending.suggestions
        .map((field) => SUGGESTION_LABEL[field] || field)
        .join(", ")}`,
    );
  for (const finding of check.blockingInteractions)
    gate.push(
      `Severe interaction not explained: ${finding.medicines.join(" + ")} — change the prescription or record why`,
    );

  if (!check.medicines) warnings.push("No medicines on this prescription");
  if (check.pendingTests)
    warnings.push(`${plural(check.pendingTests, "test")} still waiting for results`);
  if (check.outOfStock.length) warnings.push(`Out of stock: ${check.outOfStock.join(", ")}`);
  if (check.uncheckedInteractions.length)
    warnings.push(`Not interaction-checked: ${check.uncheckedInteractions.join(", ")}`);

  return { blockers, warnings };
}

export function moActions({ hasNextVisit = true, finalizeHere = false } = {}) {
  const needsNextVisit = !hasNextVisit;
  return {
    showHandOver: !finalizeHere,
    closeDisabled: needsNextVisit,
    note: needsNextVisit
      ? finalizeHere
        ? "Set the next visit before finalizing"
        : "Set the next visit before closing this patient"
      : null,
  };
}

const MAX_ACTIONS = 4;

export const patientName = (patient) => patient.name || `Patient ${patient.id}`;

const parsed = (actions) => {
  if (typeof actions !== "string") return actions;
  try {
    return JSON.parse(actions);
  } catch {
    return actions.slice(0, 40);
  }
};

const labelOf = (action) => {
  if (!action || typeof action === "string") return action;
  const type = action.type || action.action || action.kind;
  return type ? String(type).replace(/_/g, " ") : null;
};

export const actionLabels = (actions) => {
  if (!actions) return [];
  const list = parsed(actions);
  return (Array.isArray(list) ? list : [list]).map(labelOf).filter(Boolean).slice(0, MAX_ACTIONS);
};

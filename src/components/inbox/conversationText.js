export const patientNameOf = (conversation) =>
  conversation.patient?.name || `Patient ${String(conversation.patient_id ?? "").slice(0, 8)}`;

export const patientDetailOf = (conversation) =>
  conversation.patient?.phone || `Chat #${String(conversation.id).slice(0, 8)}`;

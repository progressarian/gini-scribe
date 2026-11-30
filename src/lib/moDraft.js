import { DX_STATUS_OPTS } from "../components/visit/helpers";

export const EMPTY_PROPOSAL = { medicineName: "", fromDose: "", toDose: "", reason: "" };
export const EMPTY_DIAGNOSIS = { name: "", status: "" };
export const DEFAULT_URGENCY = "today";

const readDiagnosis = (saved) => {
  const diagnosis = { ...EMPTY_DIAGNOSIS, ...saved };
  return DX_STATUS_OPTS.includes(diagnosis.status) ? diagnosis : { ...diagnosis, status: "" };
};

export const readDraft = (saved) => ({
  picked: saved?.picked || [],
  custom: saved?.custom || [],
  urgency: saved?.urgency || DEFAULT_URGENCY,
  teamNote: saved?.teamNote || "",
  proposal: { ...EMPTY_PROPOSAL, ...saved?.proposal },
  diagnosis: readDiagnosis(saved?.diagnosis),
});

const fingerprint = (draft) => {
  const { picked, custom, urgency, teamNote, proposal, diagnosis } = readDraft(draft);
  return JSON.stringify([
    picked,
    custom.map((t) => [t.name, t.price]),
    urgency,
    teamNote,
    Object.keys(EMPTY_PROPOSAL).map((k) => proposal[k] || ""),
    Object.keys(EMPTY_DIAGNOSIS).map((k) => diagnosis[k] || ""),
  ]);
};

export const sameDraft = (a, b) => fingerprint(a) === fingerprint(b);

import { ageSex } from "./labDisplay";

export default function PatientMeta({ patient }) {
  return [patient && ageSex(patient), patient?.fileNo]
    .filter(Boolean)
    .map((detail) => ` · ${detail}`)
    .join("");
}

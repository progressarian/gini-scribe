import { PATIENT_SEARCH_MIN, useCounterPatientSearch } from "../../../queries/hooks/useBilling";
import { fmtDate } from "../../../utils/helpers";
import { errorOf } from "../format";
import { initialsOf } from "./PatientHeader";

export const patientIdText = (patient) =>
  [
    patient.file_no,
    patient.ref_no && patient.ref_no !== patient.file_no && `Ref ${patient.ref_no}`,
    patient.phone,
  ]
    .filter(Boolean)
    .join(" · ");

export const ageSexText = (patient) =>
  [patient.age, String(patient.sex || "").charAt(0)].filter(Boolean).join("");

export default function OtherPatients({ query, ready, listedIds, patientId, onPick }) {
  const { data, error, refetch } = useCounterPatientSearch(query);
  if (query.trim().length < PATIENT_SEARCH_MIN) return null;
  const listed = new Set(listedIds.map(String));
  const found = ready ? data : null;
  const patients = (found?.patients || []).filter((patient) => !listed.has(String(patient.id)));

  return (
    <section className="bc-others" aria-label="Other patients">
      <h3 className="bc-group">
        Other patients<span className="bc-count">{patients.length}</span>
      </h3>
      {error ? (
        <div className="bc-list__empty" role="alert">
          {errorOf(error, "Patients could not be searched")}{" "}
          <button type="button" className="bc-linkbtn" onClick={() => refetch()}>
            Try again
          </button>
        </div>
      ) : !found ? (
        <div className="bc-list__empty">Searching…</div>
      ) : !patients.length ? (
        <div className="bc-list__empty">No other patient matches “{query.trim()}”.</div>
      ) : null}
      {patients.map((patient) => {
        const active = String(patient.id) === patientId;
        return (
          <button
            key={patient.id}
            type="button"
            className={`bc-row${active ? " bc-row--on" : ""}`}
            aria-current={active ? "true" : undefined}
            onClick={() => onPick(patient.id)}
          >
            <span className="bc-avatar" aria-hidden="true">
              {initialsOf(patient.name)}
            </span>
            <span className="bc-row__top">
              <span className="bc-row__name">{patient.name}</span>
              {ageSexText(patient) && <span className="bc-row__status">{ageSexText(patient)}</span>}
            </span>
            <span className="bc-row__meta">{patientIdText(patient) || "—"}</span>
            <span className="bc-row__meta">
              {patient.last_visit ? `Last visit ${fmtDate(patient.last_visit)}` : "No visit yet"}
            </span>
          </button>
        );
      })}
      {found?.more && (
        <div className="bc-list__empty">More patients match — type more to narrow it down.</div>
      )}
    </section>
  );
}

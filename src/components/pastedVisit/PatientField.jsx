import { useState } from "react";
import useDebounced from "../../hooks/useDebounced";
import { useDepositPatientSearch } from "../../queries/hooks/useBilling";
import Field from "./Field";

export const patientLine = (p) =>
  [p.file_no, [p.age && `${p.age}Y`, p.sex].filter(Boolean).join(" "), p.phone]
    .filter(Boolean)
    .join(" • ");

export default function PatientField({ patient, header, mismatch, onChange, problem }) {
  const [text, setText] = useState(patient?.file_no ?? header.file_no ?? "");
  const term = text.trim();
  const settled = useDebounced(term);
  const searching = !patient && term.length >= 2;
  const {
    data: found = [],
    isFetching,
    isError,
  } = useDepositPatientSearch(searching ? settled : "");
  const pending = isFetching || settled !== term;

  const type = (e) => {
    setText(e.target.value);
    if (patient) onChange(null);
  };
  const pick = (row) => {
    onChange(row);
    setText(row.file_no || row.name);
  };

  return (
    <div className="pv-patient">
      <Field label="Patient ID" required error={problem}>
        <input
          className="bc-field__in"
          autoComplete="off"
          value={text}
          placeholder="Patient ID, name or phone"
          onChange={type}
        />
      </Field>
      {!patient && mismatch && term === header.file_no ? (
        <p className="bc-err" role="alert">
          {mismatch.file_no} now belongs to {mismatch.name}, whose name and phone don't match this
          prescription. Search by name or phone, and check before choosing.
        </p>
      ) : null}
      {searching ? (
        <div aria-live="polite">
          {isError ? (
            <p className="bc-err">Patients could not be searched. Try again.</p>
          ) : pending ? (
            <p className="bc-hint">Searching…</p>
          ) : found.length ? (
            <ul className="bc-deposit__people" aria-label="Matching patients">
              {found.map((row) => (
                <li key={row.id}>
                  <button type="button" className="bc-deposit__person" onClick={() => pick(row)}>
                    <strong>{row.name}</strong>
                    <span className="bc-hint">{patientLine(row)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="bc-hint">
              No patient matches “{term}”. Try the name or phone, or register the patient first.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

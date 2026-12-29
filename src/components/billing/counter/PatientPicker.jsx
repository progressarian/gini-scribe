import { useState } from "react";
import useDebounced from "../../../hooks/useDebounced";
import { useDepositPatientSearch } from "../../../queries/hooks/useBilling";
import { ageSex } from "../audit/auditText";

export const idLine = (patient) =>
  [patient?.file_no, patient?.health_id, patient?.phone].filter(Boolean).join(" · ");

export default function PatientPicker({ id, onPick }) {
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search, 300).trim();
  const { data: found, isFetching, isError } = useDepositPatientSearch(debounced);
  const rows = found ?? [];

  return (
    <div className="bc-member__wide">
      <label className="bc-field" htmlFor={`${id}-patient`}>
        <span className="bc-field__lbl">
          Patient <span aria-hidden="true">*</span>
        </span>
        <input
          id={`${id}-patient`}
          className="bc-field__in"
          type="search"
          autoComplete="off"
          value={search}
          placeholder="Search by patient name, file no. or phone"
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      {debounced.length >= 2 && (
        <ul className="bc-deposit__people" aria-label="Matching patients" aria-live="polite">
          {isFetching && !rows.length ? <li className="bc-hint">Searching…</li> : null}
          {isError ? <li className="bc-err">Patients could not be searched. Try again.</li> : null}
          {!isFetching && !isError && !rows.length ? (
            <li className="bc-hint">No patient matches “{debounced}”.</li>
          ) : null}
          {rows.map((row) => (
            <li key={row.id}>
              <button type="button" className="bc-deposit__person" onClick={() => onPick(row)}>
                <strong>{row.name}</strong>
                <span className="bc-hint">
                  {idLine(row) || "—"}
                  {ageSex(row) ? ` · ${ageSex(row)}` : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

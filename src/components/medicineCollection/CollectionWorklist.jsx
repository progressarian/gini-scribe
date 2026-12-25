import { SearchX, Users } from "lucide-react";
import LoadFailed from "../billing/reportView/LoadFailed";
import { initialOf } from "../chat/chatText";
import LoadingRows from "../giniflow/LoadingRows";
import { onDay } from "../giniflow/StationDateFilter";
import LabSection, { LabEmpty } from "../giniflow/lab/LabSection";
import StatusTag from "../medicineRequests/StatusTag";
import { stateIn } from "../medicineRequests/requestStates";
import Pagination from "../ui/Pagination";
import { ROLLUPS } from "./collectionStates";
import { doctorLabel } from "../../../shared/labOnly.js";

function PatientButton({ patient, selected, onOpen }) {
  const state = stateIn(ROLLUPS, patient.status, "pending");
  const share = patient.total ? (patient.given / patient.total) * 100 : 0;
  return (
    <li>
      <button
        type="button"
        className="mcol-patient"
        aria-current={selected || undefined}
        onClick={() => onOpen(patient)}
      >
        <span className="mreq-avatar" aria-hidden="true">
          {initialOf(patient.patient_name)}
        </span>
        <span className="mcol-patient__who">
          <strong>{patient.patient_name}</strong>
          <small>
            {[patient.file_no, doctorLabel(patient.doctor_name)].filter(Boolean).join(" · ")}
          </small>
        </span>
        <span className="mcol-patient__state">
          <StatusTag state={state} />
          <span className="mcol-progress">
            <span className="lab-meter" aria-hidden="true">
              <span className="lab-meter__in" style={{ width: `${share}%` }} />
            </span>
            {patient.given} of {patient.total} given
          </span>
        </span>
      </button>
    </li>
  );
}

export default function CollectionWorklist({
  query,
  date,
  term,
  page,
  pageSize,
  onPage,
  selectedId,
  onOpen,
  onClearSearch,
}) {
  const patients = query.data?.patients || [];
  const total = query.data?.total || 0;
  return (
    <LabSection
      className={`ar-col${query.isPlaceholderData ? " is-stale" : ""}`}
      icon={Users}
      tone="muted"
      title="Patients to serve"
      count={query.data ? total : undefined}
    >
      {query.isLoading ? (
        <LoadingRows label="Loading patients" rows={6} />
      ) : !query.data ? (
        <LoadFailed title="Unable to load patients" error={query.error} onRetry={query.refetch} />
      ) : patients.length ? (
        <>
          <ul className="mcol-patients">
            {patients.map((patient) => (
              <PatientButton
                key={patient.patient_id}
                patient={patient}
                selected={selectedId === patient.patient_id}
                onOpen={onOpen}
              />
            ))}
          </ul>
          <div className="mcol-pager">
            <Pagination
              page={page}
              pageSize={pageSize}
              total={total}
              onChange={onPage}
              disabled={query.isFetching}
              unit="patients"
            />
          </div>
        </>
      ) : (
        <LabEmpty
          icon={term ? SearchX : Users}
          title={
            term
              ? `Nobody matches “${term}” ${onDay(date)}`
              : `No medicines prescribed ${onDay(date)}`
          }
          action={term ? { label: "Clear search", onClick: onClearSearch } : null}
        >
          Patients appear here once a doctor prescribes medicines for them.
        </LabEmpty>
      )}
    </LabSection>
  );
}

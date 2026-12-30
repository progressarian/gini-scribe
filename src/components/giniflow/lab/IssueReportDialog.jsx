import ConfirmModal from "../../ui/ConfirmModal";
import { countOf } from "./labDisplay";
import PatientMeta from "./PatientMeta";

export default function IssueReportDialog({
  patient,
  missing,
  report,
  waiting = 0,
  busy,
  error,
  onIssue,
  onCancel,
}) {
  return (
    <ConfirmModal
      open
      variant="brand"
      width={520}
      title="Issue this lab report?"
      message={
        <>
          {patient?.name ? (
            <p className="lrp__patient">
              <strong>{patient.name}</strong>
              <PatientMeta patient={patient} />
            </p>
          ) : null}
          {missing.length ? (
            <p className="lrp__waiting">No values yet for: {missing.join(", ")}</p>
          ) : null}
          {waiting ? (
            <p className="lrp__waiting">
              {countOf(waiting, "value")} not approved yet will not be on this report.
            </p>
          ) : null}
          <p>
            The signed report is saved to the patient's record, and the patient is told it is ready.
            {report.version > 0
              ? " It is marked as amended, and the QR on the earlier paper opens this new version."
              : ""}
          </p>
        </>
      }
      confirmLabel={busy ? "Issuing…" : "Issue report"}
      busy={busy}
      error={error}
      onConfirm={onIssue}
      onCancel={onCancel}
    />
  );
}

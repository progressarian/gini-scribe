import { useState } from "react";
import ConfirmModal from "../../ui/ConfirmModal";
import { countOf } from "./labDisplay";
import ReasonField from "./ReasonField";
import PatientMeta from "./PatientMeta";

const REASON_MIN = 3;

export default function ApproveResultsDialog({
  patient,
  values,
  clearing,
  missing,
  report,
  waiting = 0,
  held = 0,
  busy,
  error,
  onApprove,
  onCancel,
}) {
  const [reason, setReason] = useState("");
  const alarmed = values.filter((value) => value.alarm);
  const issues = Boolean(report?.issuable) && (!held || report.qrActive);
  const reportOnly = !values.length && !clearing.length;
  const confirmLabel = reportOnly
    ? "Issue report"
    : `Approve ${countOf(values.length || clearing.length, values.length ? "value" : "removal")}`;
  return (
    <ConfirmModal
      open
      variant="brand"
      width={520}
      title={reportOnly ? "Issue this lab report?" : "Approve these results?"}
      message={
        <>
          {patient?.name ? (
            <p className="lrp__patient">
              <strong>{patient.name}</strong>
              <PatientMeta patient={patient} />
            </p>
          ) : null}
          {values.length ? (
            <ul className="lrp__values" aria-label="Values to approve">
              {values.map((value) => (
                <li key={value.key} className={value.flag ? "is-flagged" : undefined}>
                  <span>{value.name}</span>
                  <span>
                    {value.text} {value.unit}
                    {value.flag ? <strong> {value.flag}</strong> : null}
                    {value.check ? <strong> · Far outside the usual range</strong> : null}
                    {value.alarm ? <strong> · {value.alarm}</strong> : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {clearing.length ? (
            <p className="lrp__waiting">Removed from the patient: {clearing.join(", ")}</p>
          ) : null}
          {missing.length ? (
            <p className="lrp__waiting">No values yet for: {missing.join(", ")}</p>
          ) : null}
          {reportOnly && waiting ? (
            <p className="lrp__waiting">
              {countOf(waiting, "value")} not approved yet will not be on this report.
            </p>
          ) : null}
          <p>
            {reportOnly
              ? "The signed report is saved to the patient's record, and the patient is told it is ready."
              : issues
                ? held
                  ? `Doctors see these values now. ${countOf(held, "other value")} not approved yet will not be on the report. The issued report is updated on the same QR, and the patient is told.`
                  : "Doctors see these values now. The signed report is saved to the patient's record, and the patient is told it is ready."
                : held
                  ? `Doctors and the patient see these values now. ${countOf(held, "other value")} not approved yet will stay in the lab.`
                  : "Doctors and the patient see these values now. No signed report is made, because this test was not run in this lab."}
            {issues && report.version > 0
              ? " It is marked as amended, and the QR on the earlier paper opens this new version."
              : ""}
          </p>
          {alarmed.length ? (
            <ReasonField
              label="Why the alarmed values are safe to approve (required)"
              value={reason}
              onChange={setReason}
              placeholder="e.g. Repeated on the machine, same value"
            />
          ) : null}
        </>
      }
      confirmLabel={busy ? "Approving…" : confirmLabel}
      confirmDisabled={alarmed.length > 0 && reason.trim().length < REASON_MIN}
      busy={busy}
      error={error}
      onConfirm={() => onApprove(alarmed.length ? reason.trim() : null)}
      onCancel={onCancel}
    />
  );
}

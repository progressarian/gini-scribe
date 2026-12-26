import { useState } from "react";
import { useIssueLabReport, useStopLabReportQr } from "../../../queries/hooks/useGiniflowLab";
import { errorOf } from "../../billing/format";
import ConfirmModal from "../../ui/ConfirmModal";
import OptionCards from "../../ui/OptionCards";
import { countOf } from "./labDisplay";
import ReasonField from "./ReasonField";
import PatientMeta from "./PatientMeta";

const REASON_MIN = 3;
const CHOICE = { update: "update", renew: "renew", stop: "stop" };

const choicesFor = (stale) => [
  {
    value: CHOICE.update,
    label: "Update report on same QR",
    description: stale
      ? "The QR already printed opens the new report. The patient is told it is ready."
      : "Nothing to update. This QR already shows every approved value.",
    disabled: !stale,
  },
  {
    value: CHOICE.renew,
    label: "Stop and make a new QR",
    description:
      "The printed QR stops working for good. The approved values go out with a new QR, and the patient is told. Print the report again.",
  },
  {
    value: CHOICE.stop,
    label: "Only stop the QR",
    description: "The printed QR stops working for good. No QR works until you issue again.",
  },
];

const BUTTONS = {
  update: { label: "Update report", busy: "Updating…", failed: "Could not update the report" },
  renew: { label: "Make new QR", busy: "Making a new QR…", failed: "Could not make a new QR" },
  stop: { label: "Stop QR", busy: "Stopping…", failed: "Could not stop the QR" },
};

export default function QrOptionsDialog({ target, patient, report, waiting, missing, onClose }) {
  const stale = report.status === "changed";
  const [choice, setChoice] = useState(stale ? CHOICE.update : CHOICE.renew);
  const [reason, setReason] = useState("");
  const issue = useIssueLabReport();
  const stopQr = useStopLabReportQr();
  const updating = choice === CHOICE.update;
  const action = updating ? issue : stopQr;
  const busy = issue.isPending || stopQr.isPending;
  const button = BUTTONS[choice];

  const confirm = () =>
    updating
      ? issue.mutate({ ...target, fingerprint: report.fingerprint }, { onSuccess: onClose })
      : stopQr.mutate(
          { ...target, reason: reason.trim(), renew: choice === CHOICE.renew },
          { onSuccess: onClose },
        );

  return (
    <ConfirmModal
      open
      width={480}
      variant={updating ? "brand" : "danger"}
      title="QR on this report"
      message={
        <div className="gf gf-layer lab-dlg">
          {patient?.name ? (
            <p className="lrp__patient">
              <strong>{patient.name}</strong>
              <PatientMeta patient={patient} />
            </p>
          ) : null}
          <OptionCards
            legend="What to do"
            options={choicesFor(stale)}
            value={choice}
            onSelect={setChoice}
            disabled={busy}
          />
          {choice !== CHOICE.stop && waiting ? (
            <p className="lrp__waiting">
              {countOf(waiting, "value")} not approved yet will not be on the report.
            </p>
          ) : null}
          {choice !== CHOICE.stop && missing.length ? (
            <p className="lrp__waiting">No values yet for: {missing.join(", ")}</p>
          ) : null}
          {updating ? null : (
            <ReasonField
              label="Reason"
              value={reason}
              onChange={setReason}
              placeholder="e.g. The paper was given to the wrong person"
            />
          )}
        </div>
      }
      confirmLabel={busy ? button.busy : button.label}
      busy={busy}
      confirmDisabled={!updating && reason.trim().length < REASON_MIN}
      error={action.isError ? errorOf(action.error, button.failed) : null}
      onConfirm={confirm}
      onCancel={onClose}
    />
  );
}

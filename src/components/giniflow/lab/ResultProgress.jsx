import { useState } from "react";
import { FileUp, ListChecks } from "lucide-react";
import ConfirmModal from "../../ui/ConfirmModal";
import Ico from "../Ico";
import { countOf } from "./labDisplay";

export const resultsStillDue = (progress) =>
  progress?.started && !progress.complete ? progress : null;

const notIn = (progress) => progress.tests.filter((test) => test.state !== "in");

export const dueText = (progress) =>
  notIn(progress)
    .map((test) =>
      test.state === "partial" ? `${test.name} (${test.missing.join(", ")})` : test.name,
    )
    .join(", ");

function Meter({ progress }) {
  const { valuesIn, toApprove, valuesTotal } = progress;
  const share = (count) => `${valuesTotal ? (count / valuesTotal) * 100 : 0}%`;
  return (
    <span className="lab-meter" aria-hidden="true">
      <span className="lab-meter__in" style={{ width: share(valuesIn) }} />
      <span className="lab-meter__review" style={{ width: share(toApprove) }} />
    </span>
  );
}

const machinesText = (test) => (test.machines.length ? ` · ${test.machines.join(" + ")}` : "");

function Summary({ progress }) {
  return (
    <span>
      <strong>
        {progress.done} of {countOf(progress.total, "result")} in
      </strong>
      {progress.valuesTotal > progress.total &&
        ` · ${progress.valuesIn} of ${countOf(progress.valuesTotal, "value")}`}
      {progress.toApprove > 0 && ` · ${progress.toApprove} to approve`}
    </span>
  );
}

export function ResultProgressLine({ progresses, awaitingReport = false }) {
  const shown = progresses.filter(Boolean);
  if (!shown.length) return null;
  if (awaitingReport && !shown.some((progress) => progress.started)) {
    return (
      <div className="lab-results-line">
        <Ico as={FileUp} />
        <span>No values typed — report still to upload</span>
      </div>
    );
  }
  const sum = (field) => shown.reduce((total, progress) => total + progress[field], 0);
  const progress = {
    total: sum("total"),
    done: sum("done"),
    valuesIn: sum("valuesIn"),
    valuesTotal: sum("valuesTotal"),
    toApprove: sum("toApprove"),
    tests: shown.flatMap((item) => item.tests),
  };
  const pending = notIn(progress);
  return (
    <div className="lab-results-line">
      <Ico as={ListChecks} />
      <Meter progress={progress} />
      <Summary progress={progress} />
      {pending.length > 0 && (
        <span className="lab-results-line__due" title={dueText(progress)}>
          Pending: {pending.map((test) => `${test.name}${machinesText(test)}`).join(", ")}
        </span>
      )}
    </div>
  );
}

export function ResultSummary({ progress }) {
  if (!progress) return null;
  return (
    <div className="lab-results__sum" aria-live="polite">
      <Summary progress={progress} />
      <Meter progress={progress} />
    </div>
  );
}

export function FinishWithoutRest({
  progress,
  patient,
  unsaved = [],
  onFinish,
  busy,
  isOrder = false,
}) {
  const [asking, setAsking] = useState(false);
  if (!progress || progress.done + progress.valuesIn <= 0) return null;
  const allIn = progress.complete;
  if (allIn && !isOrder) return null;
  return (
    <>
      <button
        type="button"
        className="st-btn st-btn-g"
        disabled={busy}
        onClick={() => (allIn && !unsaved.length ? onFinish(() => {}) : setAsking(true))}
      >
        {allIn ? (busy ? "Completing…" : "Complete order") : "Complete without the rest"}
      </button>
      <ConfirmModal
        open={asking && unsaved.length > 0}
        title="Save the typed values first"
        message={
          <>
            <strong>{patient.name}</strong>
            {patient.fileNo ? ` (${patient.fileNo})` : ""}
            <br />
            <br />
            Changed but not saved: <strong>{unsaved.join(", ")}</strong>
            <br />
            <br />
            Save them first, then complete the order.
          </>
        }
        cancelLabel="Go back and save"
        onCancel={() => setAsking(false)}
      />
      <ConfirmModal
        open={asking && !allIn && unsaved.length === 0}
        title="Complete with results missing?"
        message={
          <>
            <strong>{patient.name}</strong>
            {patient.fileNo ? ` (${patient.fileNo})` : ""}
            <br />
            <br />
            Not in or not approved: <strong>{dueText(progress)}</strong>
            <br />
            <br />
            The MO and doctor will stop waiting, and will see that these values are missing. A
            result that arrives later can still be saved.
          </>
        }
        confirmLabel={busy ? "Completing…" : "Complete without the rest"}
        busy={busy}
        onCancel={() => setAsking(false)}
        onConfirm={() => onFinish(() => setAsking(false))}
      />
    </>
  );
}

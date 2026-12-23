import { useState } from "react";
import {
  CircleCheck,
  CircleDashed,
  CircleDot,
  FileUp,
  Hourglass,
  ListChecks,
  UserCheck,
} from "lucide-react";
import ConfirmModal from "../../ui/ConfirmModal";
import Ico from "../Ico";
import { countOf } from "./labDisplay";

const STATES = {
  in: { icon: CircleCheck, label: "Result in", badge: "b-grn" },
  review: { icon: UserCheck, label: "Needs approval", badge: "b-amb" },
  partial: { icon: CircleDot, label: "Partly in", badge: "b-amb" },
  waiting: { icon: CircleDashed, label: "Pending", badge: "b-ink" },
};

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

function ValueRow({ value }) {
  return (
    <li className="lab-value">
      <span className="lab-value__name">{value.testName}</span>
      <span className={`lab-value__result${value.critical ? " is-critical" : ""}`}>
        <strong>{value.value || "—"}</strong> {value.unit}
      </span>
      {value.flag && <span className="badge b-red">{value.flag}</span>}
      {value.critical && <span className="badge b-red">Critical</span>}
      {value.needsApproval && (
        <span className="badge b-amb">
          Not approved{value.machine ? ` · ${value.machine}` : ""}
        </span>
      )}
    </li>
  );
}

function TestResult({ test }) {
  const state = STATES[test.state];
  const showsMissing = test.state === "partial" || test.asFile;
  return (
    <li className={`lab-result is-${test.state}`}>
      <div className="lab-result__head">
        <Ico as={state.icon} />
        <span className="lab-result__name">{test.name}</span>
        {test.state !== "in" && test.machines.length > 0 && (
          <span className="lab-result__machine">{test.machines.join(" + ")}</span>
        )}
        {test.total > 1 && (
          <span className="lab-result__count">
            {test.got} of {test.total}
          </span>
        )}
        <span className={`badge ${state.badge}`}>{state.label}</span>
      </div>
      {test.values.length > 0 && (
        <ul className="lab-result__values">
          {test.values.map((value) => (
            <ValueRow key={value.testName} value={value} />
          ))}
        </ul>
      )}
      {showsMissing && test.missing.length > 0 && (
        <p className="lab-result__missing">
          <Ico as={Hourglass} size={13} /> Still to come: {test.missing.join(", ")}
        </p>
      )}
    </li>
  );
}

export function ResultProgressPanel({ progress, patient, unsaved = [], onFinish, onReview, busy }) {
  const [asking, setAsking] = useState(false);
  if (!progress) return null;
  const canFinish = onFinish && progress.done + progress.valuesIn > 0 && !progress.complete;
  return (
    <div className="lab-results" aria-live="polite">
      <div className="lab-results__sum">
        <Summary progress={progress} />
        <Meter progress={progress} />
      </div>
      <ul className="lab-results__list">
        {progress.tests.map((test) => (
          <TestResult key={test.name} test={test} />
        ))}
      </ul>
      {!progress.complete && (
        <p className="dp-hint">
          The order is marked complete by itself when the last result is saved. Values that are in
          are already on the patient&apos;s chart; values not approved yet are not.
        </p>
      )}
      <div className="lab-results__acts">
        {onReview && progress.toApprove > 0 && (
          <button type="button" className="st-btn st-btn-tl" onClick={onReview}>
            <Ico as={UserCheck} /> Approve {countOf(progress.toApprove, "value")}
          </button>
        )}
        {canFinish && (
          <button
            type="button"
            className="st-btn st-btn-g"
            disabled={busy}
            onClick={() => setAsking(true)}
          >
            Complete without the rest
          </button>
        )}
      </div>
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
            Save them below, then complete the order.
          </>
        }
        cancelLabel="Go back and save"
        onCancel={() => setAsking(false)}
      />
      <ConfirmModal
        open={asking && unsaved.length === 0}
        title="Complete with results missing?"
        message={
          <>
            <strong>{patient.name}</strong>
            {patient.fileNo ? ` (${patient.fileNo})` : ""}
            <br />
            <br />
            Not in yet: <strong>{dueText(progress)}</strong>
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
    </div>
  );
}

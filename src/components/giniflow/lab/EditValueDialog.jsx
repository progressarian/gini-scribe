import { Fragment, useState } from "react";
import ConfirmModal from "../../ui/ConfirmModal";
import InfoTip from "../../ui/InfoTip";
import { useEditAnalyzerValue } from "../../../queries/hooks/useLabAnalyzers";
import { TYPED_VALUE_MAX, typedValueProblem } from "../../../../shared/labBridge";
import ReasonField from "./ReasonField";
import { time } from "./analyzerDisplay";
import "./EditValueDialog.css";

function ResultInfo({ result }) {
  const facts = [
    ["Analyzer", result.analyzerName],
    ["Code", result.hostCode],
    ["Unit sent", result.analyzerUnit],
    ["Measured", time(result.measuredAt || result.receivedAt)],
    ["Earlier runs", result.earlierRuns || "None"],
  ].filter(([, value]) => value);
  return (
    <div className="evd__info">
      <dl>
        {facts.map(([label, value]) => (
          <Fragment key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </Fragment>
        ))}
      </dl>
      <p>The old value, the reason and your name are saved. The result still has to be verified.</p>
    </div>
  );
}

export default function EditValueDialog({ tube, result, onClose, onToast }) {
  const edit = useEditAnalyzerValue();
  const was = `${result.comparator || ""}${result.value ?? ""}`;
  const [value, setValue] = useState(was);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const typed = value.trim();
  const changed = typed !== was;
  const problem = changed ? typedValueProblem(typed, result) : null;
  const who = tube.patient;
  const about = [
    `File ${who.fileNo || "—"}`,
    [who.age && `${who.age} y`, who.sex].filter(Boolean).join(" / "),
  ].filter(Boolean);

  const save = async () => {
    setError("");
    try {
      await edit.mutateAsync({ id: result.id, value: typed, was, reason: reason.trim() });
      onToast?.(`${result.testName} changed to ${typed} for ${who.name}. Verify it when ready.`);
      onClose();
    } catch (e) {
      setError(e?.response?.data?.error || "The value could not be changed. Try again.");
    }
  };

  return (
    <ConfirmModal
      open
      variant="brand"
      width={460}
      title={
        <div className="evd__title">
          <span>Edit {result.testName}</span>
          <InfoTip label="this result">
            <ResultInfo result={result} />
          </InfoTip>
        </div>
      }
      confirmLabel={edit.isPending ? "Saving…" : "Save value"}
      confirmDisabled={!changed || Boolean(problem) || reason.trim().length < 3}
      busy={edit.isPending}
      error={error || null}
      onConfirm={save}
      onCancel={onClose}
      message={
        <div className="evd">
          <div className="evd__who">
            <div>
              <div className="evd__name">{who.name}</div>
              <div className="evd__muted">{about.join(" · ")}</div>
            </div>
            <span className="evd__tube">Tube {tube.accession}</span>
          </div>
          <dl className="evd__facts">
            <div>
              <dt>Value now</dt>
              <dd className={result.critical ? "evd__crit" : undefined}>
                {was || "No value"} <span className="evd__muted">{result.unit || ""}</span>
              </dd>
            </div>
            <div>
              <dt>Normal range</dt>
              <dd>{result.refRange || "Not set"}</dd>
            </div>
          </dl>
          <div className="evd__field">
            <label htmlFor="edit-value">New value (required)</label>
            <div className="evd__input">
              <input
                id="edit-value"
                type="text"
                value={value}
                maxLength={TYPED_VALUE_MAX}
                aria-invalid={problem ? true : undefined}
                aria-describedby={problem ? "edit-value-problem" : undefined}
                onChange={(e) => setValue(e.target.value)}
              />
              {result.unit ? <span className="evd__muted evd__unit">{result.unit}</span> : null}
            </div>
            {problem ? (
              <div id="edit-value-problem" className="evd__problem" role="alert">
                {problem}
              </div>
            ) : !changed && reason.trim() ? (
              <div className="evd__muted" role="status">
                Enter a value different from the current one.
              </div>
            ) : null}
          </div>
          <ReasonField
            label="Reason (required)"
            value={reason}
            onChange={setReason}
            maxLength={200}
            placeholder="e.g. Analyzer screen shows a different value"
          />
        </div>
      }
    />
  );
}

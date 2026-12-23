import { useState } from "react";
import ConfirmModal from "../../ui/ConfirmModal";
import { useEditAnalyzerValue } from "../../../queries/hooks/useLabAnalyzers";
import { TYPED_VALUE_MAX, typedValueProblem } from "../../../../shared/labBridge";
import ReasonField from "./ReasonField";
import "./FixMessageDialog.css";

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
      title={`Edit ${result.testName}`}
      confirmLabel={edit.isPending ? "Saving…" : "Save value"}
      confirmDisabled={!changed || Boolean(problem) || reason.trim().length < 3}
      busy={edit.isPending}
      error={error || null}
      onConfirm={save}
      onCancel={onClose}
      message={
        <div className="fmd">
          <p>
            <strong>{who.name}</strong> · Health ID {who.healthId || "—"} · Tube{" "}
            <strong>{tube.accession}</strong>
          </p>
          <label className="fmd__tube">
            Value (required)
            <span className="fmd__value">
              <input
                type="text"
                value={value}
                maxLength={TYPED_VALUE_MAX}
                aria-invalid={problem ? true : undefined}
                aria-describedby="edit-value-help"
                onChange={(e) => setValue(e.target.value)}
              />
              <span className="fmd__muted">{result.unit || ""}</span>
            </span>
          </label>
          <div id="edit-value-help" className={problem ? "fmd__problem" : "fmd__muted"}>
            {problem ||
              `Now ${was || "no value"}${result.refRange ? ` · Range ${result.refRange}` : ""}`}
          </div>
          <ReasonField
            label="Reason (required)"
            value={reason}
            onChange={setReason}
            maxLength={200}
            placeholder="e.g. Analyzer screen shows 126.9"
          >
            <span className="arv-muted">
              The old value, the reason and your name are saved. The result still has to be
              verified.
            </span>
          </ReasonField>
        </div>
      }
    />
  );
}

import { useId, useState } from "react";
import { useEditAnalyzerValue } from "../../../queries/hooks/useLabAnalyzers";
import {
  EDITED_IN_PLACE_REASON,
  TYPED_VALUE_MAX,
  typedValueProblem,
} from "../../../../shared/labBridge";
import { errorOf } from "../../billing/format";
import "./AnalyzerValueInput.css";

export default function AnalyzerValueInput({
  result,
  patientName,
  label,
  className = "avi",
  inputClassName = "avi__input",
  disabled = false,
  onToast,
  children,
}) {
  const edit = useEditAnalyzerValue();
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const errorId = useId();
  const saved = `${result.comparator || ""}${result.value ?? ""}`;

  const change = (value) => {
    setError("");
    setDraft({ id: draft?.id ?? result.id, was: draft?.was ?? saved, value });
  };

  const save = async () => {
    if (!draft || edit.isPending) return;
    const typed = draft.value.trim();
    if (typed === draft.was) return setDraft(null);
    const notSaved = typed ? `“${typed}” was not saved.` : "The empty value was not saved.";
    const problem = typedValueProblem(typed, result);
    if (problem) {
      setError(`${notSaved} ${problem}`);
      return setDraft(null);
    }
    try {
      await edit.mutateAsync({
        id: draft.id,
        value: typed,
        was: draft.was,
        reason: EDITED_IN_PLACE_REASON,
      });
      onToast?.(
        `${result.testName} changed to ${typed}${patientName ? ` for ${patientName}` : ""}.`,
      );
    } catch (e) {
      setError(`${notSaved} ${errorOf(e, "Try again.")}`);
    }
    setDraft(null);
  };

  const onKeyDown = (e) => {
    if (e.key === "Enter") e.currentTarget.blur();
    if (e.key === "Escape" && draft) {
      e.stopPropagation();
      setDraft(null);
    }
  };

  return (
    <>
      <span className={className}>
        <input
          type="text"
          className={`${inputClassName}${error ? " lr-invalid" : ""}`}
          value={draft ? draft.value : saved}
          placeholder="—"
          maxLength={TYPED_VALUE_MAX}
          disabled={disabled}
          readOnly={edit.isPending}
          aria-label={label}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => change(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={save}
        />
        {edit.isPending ? (
          <span className="avi__saving" role="status">
            Saving…
          </span>
        ) : null}
        {children}
      </span>
      {error ? (
        <span className="avi__error" id={errorId} role="alert">
          {error}
        </span>
      ) : null}
    </>
  );
}

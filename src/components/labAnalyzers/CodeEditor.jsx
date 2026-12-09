import { useState } from "react";
import FormField from "../ui/FormField";
import SearchBox from "../ui/SearchBox";
import { toast } from "../../stores/uiStore";
import { errorOf } from "../billing/format";
import {
  useAnalyzerTestSearch,
  useCreateAnalyzerCode,
  useUpdateAnalyzerCode,
} from "../../queries/hooks/useLabAnalyzers";
import { HOST_CODE_PATTERN } from "../../../shared/labBridge";
import "./labAnalyzers.css";

const EMPTY = {
  hostCode: "",
  machineCode: "",
  test: null,
  unit: "",
  valueFactor: "1",
  qualitative: false,
  loinc: "",
  notes: "",
};

const draftOf = (code) => ({
  hostCode: code.hostCode,
  machineCode: code.machineCode || "",
  test: { id: code.testId, name: code.testName },
  unit: code.unit || "",
  valueFactor: String(code.valueFactor),
  qualitative: code.qualitative,
  loinc: code.loinc || "",
  notes: code.notes || "",
});

function problemsOf(draft) {
  const problems = {};
  if (!HOST_CODE_PATTERN.test(draft.hostCode)) {
    problems.hostCode = "Enter the code the analyzer sends, e.g. 820 or NEUT#";
  }
  if (!draft.test) problems.test = "Pick the Scribe test this code fills";
  const factor = Number(draft.valueFactor);
  if (!Number.isFinite(factor) || factor <= 0) problems.valueFactor = "Enter a number above 0";
  return problems;
}

const bodyOf = (draft) => ({
  hostCode: draft.hostCode.trim(),
  machineCode: draft.machineCode.trim() || null,
  testId: draft.test.id,
  unit: draft.unit.trim() || null,
  valueFactor: Number(draft.valueFactor),
  qualitative: draft.qualitative,
  loinc: draft.loinc.trim() || null,
  notes: draft.notes.trim() || null,
});

function TestPicker({ value, onChange, error }) {
  const [q, setQ] = useState("");
  const { data: tests = [], isFetching, isError } = useAnalyzerTestSearch(q);
  if (value) {
    return (
      <div className="lan-picked">
        <span>
          <strong>{value.name}</strong>
          {value.reportName ? <span className="flow-muted"> · {value.reportName}</span> : null}
        </span>
        <button
          type="button"
          className="flow-btn flow-btn-ghost flow-btn-mini"
          onClick={() => onChange(null)}
        >
          Change
        </button>
      </div>
    );
  }
  const searching = q.trim().length >= 2;
  const status = !searching
    ? "Type at least two letters"
    : isError
      ? "Could not search the tests. Try again."
      : isFetching && !tests.length
        ? "Searching…"
        : !tests.length
          ? `No test matches “${q.trim()}”`
          : "";
  return (
    <div
      className="lan-picker"
      role="group"
      aria-label="Scribe test"
      onKeyDown={(e) => {
        if (e.key === "Escape" && q) {
          e.stopPropagation();
          setQ("");
        }
      }}
    >
      <div className="lan-picker__field">
        <SearchBox
          alwaysOpen
          value={q}
          onChange={setQ}
          label="Search tests"
          placeholder="Search tests by name, e.g. TSH"
        />
        {searching && !isError && tests.length ? (
          <ul className="lan-picker__list" aria-label="Matching tests">
            {tests.map((test) => (
              <li key={test.id}>
                <button
                  type="button"
                  className="lan-picker__item"
                  onClick={() => {
                    onChange(test);
                    setQ("");
                  }}
                >
                  <strong>{test.name}</strong>
                  <span className="flow-muted">
                    {[test.reportName, test.unit].filter(Boolean).join(" · ") || "Not on a report"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <small
        className={
          isError && searching
            ? "form-field__error lan-picker__status"
            : "flow-muted lan-picker__status"
        }
        aria-live="polite"
      >
        {error || status}
      </small>
    </div>
  );
}

export default function CodeEditor({ modelId, code, onDone }) {
  const [draft, setDraft] = useState(code ? draftOf(code) : EMPTY);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const create = useCreateAnalyzerCode();
  const update = useUpdateAnalyzerCode();
  const pending = create.isPending || update.isPending;
  const problems = touched ? problemsOf(draft) : {};
  const typed = (key) => (e) => setDraft({ ...draft, [key]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(problemsOf(draft)).length) return;
    setError("");
    try {
      if (code) {
        const saved = await update.mutateAsync({ id: code.id, ...bodyOf(draft) });
        toast(
          saved.replaced
            ? `Saved code ${saved.code.hostCode}. Earlier results keep the old mapping`
            : `Saved code ${saved.code.hostCode}`,
          "success",
        );
      } else {
        const saved = await create.mutateAsync({ modelId, ...bodyOf(draft) });
        toast(`Added code ${saved.hostCode} → ${saved.testName}`, "success");
        setDraft(EMPTY);
      }
      setTouched(false);
      onDone();
    } catch (err) {
      setError(errorOf(err, "Could not save the code"));
    }
  };

  return (
    <form
      aria-label={code ? `Edit code ${code.hostCode}` : "Add analyzer code"}
      onSubmit={submit}
      noValidate
    >
      <div className="bill-form lan-form lan-form--wide">
        <FormField
          label="Host code"
          required
          error={problems.hostCode}
          hint="The test code the analyzer sends to Scribe"
        >
          <input
            className="jb-assign"
            maxLength={30}
            value={draft.hostCode}
            onChange={(e) => setDraft({ ...draft, hostCode: e.target.value.replace(/\s/g, "") })}
          />
        </FormField>
        <FormField label="Machine code" hint="The number shown on the analyzer, if different">
          <input
            className="jb-assign"
            maxLength={20}
            value={draft.machineCode}
            onChange={typed("machineCode")}
          />
        </FormField>
        <div className="fset__field lan-form__test">
          <span className="lan-form__label">
            Scribe test{" "}
            <span className="form-field__required" aria-hidden="true">
              *
            </span>
          </span>
          <TestPicker
            value={draft.test}
            onChange={(test) => setDraft({ ...draft, test })}
            error={problems.test}
          />
        </div>
        <FormField label="Unit" hint="Leave empty to use the unit the analyzer sends">
          <input className="jb-assign" maxLength={20} value={draft.unit} onChange={typed("unit")} />
        </FormField>
        <FormField
          label="Multiply value by"
          required
          error={problems.valueFactor}
          hint="1 unless the analyzer reports in a different unit"
        >
          <input
            className="jb-assign"
            inputMode="decimal"
            maxLength={12}
            value={draft.valueFactor}
            onChange={typed("valueFactor")}
          />
        </FormField>
        <FormField label="LOINC">
          <input
            className="jb-assign"
            maxLength={20}
            value={draft.loinc}
            onChange={typed("loinc")}
          />
        </FormField>
        <FormField label="Notes">
          <input
            className="jb-assign"
            maxLength={300}
            value={draft.notes}
            onChange={typed("notes")}
          />
        </FormField>
        <label className="lan-check">
          <input
            type="checkbox"
            checked={draft.qualitative}
            onChange={(e) => setDraft({ ...draft, qualitative: e.target.checked })}
          />
          Result is reactive / non-reactive (qualitative)
        </label>
      </div>
      {error ? (
        <p className="bill-dialog__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="bill-dialog__actions">
        {code ? (
          <button type="button" className="flow-btn flow-btn-ghost" onClick={onDone}>
            Cancel
          </button>
        ) : null}
        <button type="submit" className="flow-btn flow-btn-primary" disabled={pending}>
          {pending ? "Saving…" : "Save code"}
        </button>
      </div>
    </form>
  );
}

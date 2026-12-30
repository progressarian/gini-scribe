import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import Ico from "./Ico";
import LoadingRows from "./LoadingRows";
import {
  useLabResults,
  useTestNameSearch,
  useSaveLabResults,
} from "../../queries/hooks/useGiniflowLab";
import { useIsSavingAnalyzerValue } from "../../queries/hooks/useLabAnalyzers";
import useAuthStore from "../../stores/authStore";
import { CAPABILITIES as CAP, hasCapability } from "../../../shared/permissions";
import ApproveTick from "./lab/ApproveTick";
import AnalyzerValueInput from "./lab/AnalyzerValueInput";
import ReportSetupBar from "./lab/ReportSetupBar";
import LabResultsFooter from "./lab/LabResultsFooter";
import { FinishWithoutRest, ResultSummary } from "./lab/ResultProgress";
import {
  WAITING,
  fieldKey,
  fillSaved,
  hasReading,
  headingsOf,
  inPlace,
  keepWorkedOut,
  matchSaved,
  mergeArrived,
  nameKey,
  pickedToApprove,
  sameValue,
  savedValue,
  setField,
  skippableIn,
  tuckEmpty,
  typedValue,
  uniqueFields,
  valuesInLab,
  withTypedTwin,
} from "./lab/labResultRows";
import { countOf } from "./lab/labDisplay";
import ConfirmModal from "../ui/ConfirmModal";
import Dropdown from "../ui/Dropdown";
import InfoTip from "../ui/InfoTip";
import "./LabResultsForm.css";
import {
  computeFormulas,
  formulaInputs,
  flagFor as flagAgainstRange,
  formulaUsesPatient,
  notANumber,
} from "../../../shared/labFormula";

// Typing the results in, instead of scanning them.
// docs/gini-flow/32-LAB-TYPED-RESULTS-PLAN.md
//
// The rows are prefilled from what this lab has actually reported before for the
// tests on the order — name, unit and reference range — and every one of them can
// be deleted or edited. The values land in lab_results, so the doctor sees them
// as ordinary labs: trended, flagged, comparable.

// A catalogue row is judged against HealthRay's own numbers; a hand-typed one
// still has only its printed range to go on.
const flagOf = (row) => {
  if (row.range) {
    const { flag, critical } = flagAgainstRange(row.value, row.range);
    return flag === "H"
      ? critical
        ? "CRITICAL"
        : "HIGH"
      : flag === "L"
        ? critical
          ? "CRITICAL"
          : "LOW"
        : null;
  }
  return flagFromText(row.value, row.refRange);
};

// The same rule the server applies, so the technician sees the flag their value
// will carry before they commit it to a patient's record — not afterwards.
const flagFromText = (value, refRange) => {
  const n = parseFloat(value);
  if (!Number.isFinite(n)) return null;
  const raw = String(refRange || "").trim();
  const between = raw.match(/^([+-]?[\d.]+)\s*(?:-|–|—|to)\s*([+-]?[\d.]+)$/i);
  const above = raw.match(/^(?:>|>=|≥)\s*([+-]?[\d.]+)/);
  const below = raw.match(/^(?:<|<=|≤)\s*([+-]?[\d.]+)/);
  const min = between ? parseFloat(between[1]) : above ? parseFloat(above[1]) : null;
  const max = between ? parseFloat(between[2]) : below ? parseFloat(below[1]) : null;
  if (min == null && max == null) return null;
  if (min != null && n < min) return "LOW";
  if (max != null && n > max) return "HIGH";
  return null;
};

const rowFromResult = (r) => ({
  testId: r.testId || null,
  testName: r.testName,
  value: savedValue(r),
  valueText: "",
  unit: r.unit || "",
  refRange: r.refRange || "",
  panelName: r.panelName || "",
});

const needsNumber = (row) =>
  row.locked && !row.calculated && !row.isGroup && (row.inputType || "numeric") === "numeric";

const NUMBER_CHARS = /^[\d.,\s<>=-]*$/;

const valueError = (row, saved) => {
  if (!needsNumber(row)) return null;
  const raw = String(row.value ?? "").trim();
  if (raw === "") return null;
  if (notANumber(raw)) return "Enter a number, e.g. 12.5 or <0.1";
  if (sameValue(raw, saved)) return null;
  const min = row.range?.minValue == null ? null : Number(row.range.minValue);
  if (min != null && min >= 0 && raw.includes("-")) return "This value can't be below zero";
  const places = row.decimals ?? 2;
  if ((raw.split(".")[1] || "").length > places)
    return places
      ? `Use up to ${places} decimal place${places === 1 ? "" : "s"}`
      : "Use a whole number";
  return null;
};

const RANGE_CHARS = /^[\d.\s<>=\-–]*$/;
const RANGE_FULL = /^(?:[<>]=?\s*-?\d+(?:\.\d+)?|-?\d+(?:\.\d+)?\s*[-–]\s*-?\d+(?:\.\d+)?)$/;
const MAX_RANGE_CHARS = 21;
const FITS_COLUMN_CHARS = 15;

const isLongRange = (refRange) => String(refRange || "").trim().length > FITS_COLUMN_CHARS;

const wrongRange = (row) => {
  const raw = String(row.refRange ?? "").trim();
  return !row.locked && raw !== "" && RANGE_CHARS.test(raw) && !RANGE_FULL.test(raw);
};

function farOff(row) {
  if (!needsNumber(row) || !row.range) return false;
  const raw = String(row.value ?? "").trim();
  const digits = raw.replace(/^[<>]=?\s*/, "");
  const max = row.range.maxValue == null ? null : Number(row.range.maxValue);
  const n = Number(digits);
  if (digits === "" || !Number.isFinite(n)) return false;
  return max != null && max > 0 && n > max * 10;
}

function AddRow({ onAdd }) {
  const [term, setTerm] = useState("");
  const { data: matches = [] } = useTestNameSearch(term);

  return (
    <div className="lr-add">
      <input
        className="ar-reason-input"
        placeholder="Add a test — start typing its name"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
      />
      {term.trim().length >= 2 && (
        <div className="lr-matches">
          {matches.map((m) => (
            <button
              key={m.canonicalName}
              type="button"
              className="lr-match"
              onClick={() => {
                onAdd({
                  testName: m.testName,
                  unit: m.unit || "",
                  refRange: m.refRange || "",
                  value: "",
                });
                setTerm("");
              }}
            >
              {m.testName}
              <span className="lr-match-meta">
                {m.unit || "—"} · {m.refRange || "no range"}
              </span>
            </button>
          ))}
          {/* The catalogue is history, and history has a first time for
              everything. A name nobody has reported before is still a result. */}
          <button
            type="button"
            className="lr-match"
            onClick={() => {
              onAdd({ testName: term.trim(), unit: "", refRange: "", value: "" });
              setTerm("");
            }}
          >
            Use “{term.trim()}” as typed
          </button>
        </div>
      )}
    </div>
  );
}

export default function LabResultsForm({
  dock,
  orderId,
  caseNo,
  focusTest = null,
  patient: owner,
  progress,
  finishing,
  onFinish,
  onSaved,
  onApproved,
  onFailed,
  onUnsaved,
  onToast,
}) {
  const { data, isLoading, error: loadError, refetch } = useLabResults({ orderId, caseNo });
  const save = useSaveLabResults();
  const [rows, setRows] = useState(null);
  const [rest, setRest] = useState([]);
  const seen = useRef([]);
  const [closed, setClosed] = useState(() => new Set());
  const [folded, setFolded] = useState(() => new Set());
  const focusSection = useRef(null);

  // Whatever has already been entered comes back for correcting; an order with
  // nothing on it yet opens on the suggested rows.
  useEffect(() => {
    if (!data || rows !== null) return;
    const entered = valuesInLab(data);
    const { rows: suggested, leftover } = fillSaved(
      (data.suggestions || []).flatMap((group) => {
        const skippable = skippableIn(group.params);
        return group.params.map((p) => ({
          testId: p.testId || null,
          testName: p.testName,
          value: "",
          valueText: "",
          unit: p.unit || "",
          refRange: p.refRange || "",
          range: p.range || null,
          formula: p.formula || null,
          decimals: p.decimals ?? 2,
          inputType: p.inputType || "numeric",
          options: p.options || [],
          calculated: !!p.calculated,
          isGroup: !!p.isGroup,
          depth: p.depth || 0,
          locked: !!p.fromCatalog,
          required: p.required !== false,
          skippable: skippable.has(p),
          panelName: group.test,
        }));
      }),
      entered,
    );
    seen.current = entered;
    const opening = tuckEmpty(suggested.map((row, place) => ({ ...row, place })));
    setRows([...opening.rows, ...leftover.map(rowFromResult)]);
    setRest(opening.rest);
    if (focusTest) {
      const keys = [
        ...(data.suggestions || []).map((group) => group.test),
        ...leftover.map((r) => r.panelName || "other"),
      ];
      setClosed(new Set(keys.filter((key) => key !== focusTest)));
    }
  }, [data, rows, focusTest]);

  const ready = rows !== null;
  useEffect(() => {
    if (!ready) return;
    const lessMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    focusSection.current?.scrollIntoView({
      behavior: lessMotion ? "auto" : "smooth",
      block: "start",
    });
  }, [ready]);

  useEffect(() => {
    if (!data || rows === null) return;
    const before = seen.current;
    const after = valuesInLab(data);
    seen.current = after;
    const next = mergeArrived({ rows, rest, before, after, toRow: rowFromResult });
    setRows(next.rows);
    setRest(next.rest);
  }, [data]);

  const progressKey = JSON.stringify((progress?.tests || []).map((test) => test.values));
  const lastProgress = useRef(progressKey);
  useEffect(() => {
    if (lastProgress.current === progressKey) return;
    lastProgress.current = progressKey;
    refetch();
  }, [progressKey, refetch]);

  const savingMachine = useIsSavingAnalyzerValue();
  const doctor = useAuthStore((s) => s.currentDoctor);
  const canChangeMachine = hasCapability(doctor, CAP.LAB_ANALYZER_REVIEW);
  const canSetUpReport = [CAP.ADMIN, CAP.LAB_TEST_CATALOG].some((cap) =>
    hasCapability(doctor, cap),
  );
  const canApprove =
    Boolean(data?.lab) && canChangeMachine && hasCapability(doctor, CAP.LAB_REPORT_VERIFY);
  const [ticks, setTicks] = useState(() => new Set());
  const [alreadyOn, setAlreadyOn] = useState(null);
  const [checking, setChecking] = useState(false);
  const [printNext, setPrintNext] = useState(false);

  const list = rows || [];
  const calculated = computeFormulas(
    list
      .filter((r) => r.testId)
      .map((r) => ({ id: r.testId, formula: r.formula, decimals: r.decimals })),
    Object.fromEntries(list.filter((r) => r.testId && !r.formula).map((r) => [r.testId, r.value])),
    data?.patientValues || {},
  );
  const patient = data?.patientValues || {};
  const usesPatient = list.some((r) => formulaUsesPatient(r.formula));
  const missingPatient = [
    patient.age == null && list.some((r) => /@age\b/.test(r.formula || "")) ? "age" : null,
    patient.female == null && list.some((r) => /@female\b/.test(r.formula || ""))
      ? "sex (male or female)"
      : null,
    patient.weight == null && list.some((r) => /@weight\b/.test(r.formula || ""))
      ? "today's weight"
      : null,
  ].filter(Boolean);
  const savedResults = data ? valuesInLab(data) : [];
  const shown = keepWorkedOut(
    list.map((r) => (r.formula ? { ...r, value: calculated[r.testId] ?? "" } : r)),
    savedResults,
  );
  const filled = uniqueFields(shown.filter((r) => !r.isGroup && typedValue(r) !== ""));
  const patch = (i, next) => setRows(setField(list, list[i], next));

  const lab = data?.lab || null;
  const published = data?.results || [];
  const { matched } = matchSaved(shown, savedResults);
  const itemOf = (row) => (row.isGroup ? null : matched.get(fieldKey(row)));
  const fromMachine = (row) => itemOf(row)?.waiting === WAITING.machine;
  const kept = new Set(filled.map((r) => itemOf(r)?.id));
  const emptyOptional = new Set(
    [
      ...matchSaved(
        rest.filter((r) => r.skippable && !hasReading(r)),
        savedResults,
      ).matched.values(),
    ].map((r) => r.id),
  );
  const machineOff = savedResults.filter(
    (r) => r.waiting === WAITING.machine && !kept.has(r.id) && !emptyOptional.has(r.id),
  );
  const cleared = savedResults.filter((r) => r.waiting !== WAITING.machine && !kept.has(r.id));
  const toClear = cleared.map((r) => r.testName);

  const publishedFor = matchSaved(shown, published).matched;
  const publishedOf = (row) => publishedFor.get(fieldKey(row));
  const stillFilled = new Set(filled.map((r) => publishedOf(r)?.id));
  const underMachine = new Set(
    savedResults.filter((r) => r.waiting === WAITING.machine).map((r) => r.replaces),
  );
  const clearing = published.filter((r) => !stillFilled.has(r.id) && !underMachine.has(r.id));

  const body = {
    clearedIds: clearing.map((r) => r.id),
    draftVersion: lab?.draftVersion ?? null,
    rows: filled.map((r) => ({
      testId: r.testId,
      testName: r.testName,
      value: r.value,
      valueText: r.valueText,
      unit: r.unit,
      refRange: r.refRange,
      panelName: r.panelName,
    })),
  };
  const machineIds = [
    ...new Set(filled.filter(fromMachine).map((r) => itemOf(r).machineResult.id)),
  ];

  const submit = () =>
    save.mutate(
      { orderId, caseNo, ...body },
      {
        onSuccess: (r) => onSaved?.(r),
        onError: (e) => {
          setPrintNext(false);
          onFailed?.(e);
        },
      },
    );

  const savedOf = (row) => {
    const result = itemOf(row);
    return result ? savedValue(result) : undefined;
  };
  const wrongValue = (row) => (fromMachine(row) ? null : valueError(row, savedOf(row)));
  const changed = filled.filter((r) => !sameValue(savedOf(r), typedValue(r)));
  const toCheck = changed.filter((r) => !wrongValue(r) && farOff(r));

  const startSave = () => (toCheck.length ? setChecking(true) : submit());

  const calculatedKeys = new Set(
    list.filter((r) => r.calculated || r.formula).map((r) => nameKey(r.testName)),
  );
  const isTyped = (name) => !calculatedKeys.has(nameKey(name));
  const unsavedChanges =
    changed.some((r) => !lab || isTyped(r.testName)) ||
    toClear.some((name) => !lab || isTyped(name));
  const unsavedNames =
    rows === null ? [] : [...changed.map((r) => r.testName), ...toClear].filter(isTyped);
  const unsavedKey = JSON.stringify(unsavedNames);
  const formKey = orderId || caseNo;
  useEffect(() => {
    onUnsaved?.(formKey, JSON.parse(unsavedKey));
  }, [onUnsaved, formKey, unsavedKey]);
  useEffect(() => () => onUnsaved?.(formKey, []), [onUnsaved, formKey]);

  const filledNames = new Set(filled.map((r) => nameKey(r.testName)));
  const isMissing = (param) => !filledNames.has(nameKey(param.testName));
  const missing = (data?.suggestions || []).flatMap((group) => {
    if (group.asFile) return [];
    const params = group.params.filter((p) => !p.isGroup);
    if (params.length && params.every(isMissing)) return [group.test];
    const due = params.filter((p) => p.required !== false && !p.calculated && isMissing(p));
    return due.length ? [`${group.test} (${due.map((p) => p.testName).join(", ")})`] : [];
  });
  const toApprove = lab
    ? filled
        .filter(
          (r) => fromMachine(r) || !sameValue(savedValue(publishedOf(r) || {}), typedValue(r)),
        )
        .map((r) => ({
          key: fieldKey(r),
          tick: `${fieldKey(r)}=${typedValue(r)}`,
          inputs: formulaInputs(r.formula).map((id) => `id:${id}`),
          field: { testId: r.testId, testName: r.testName, panelName: r.panelName },
          machineId: fromMachine(r) ? itemOf(r).machineResult.id : null,
          name: r.testName,
          blocked: fromMachine(r) ? itemOf(r).machineResult.blocked : null,
        }))
    : [];
  const approvals = canApprove ? pickedToApprove(toApprove, ticks) : new Map();
  const approvalOf = (row) => (row.isGroup ? null : approvals.get(fieldKey(row)));
  const picked = [...approvals.values()].filter((value) => value.picked);
  const tickValues = (values, on) => {
    const next = new Set(ticks);
    for (const { tick } of values) {
      if (on) next.add(tick);
      else next.delete(tick);
    }
    setTicks(next);
  };
  const fileTests = (data?.suggestions || []).filter((g) => g.asFile).map((g) => g.test);
  const onlyFiles =
    fileTests.length > 0 &&
    fileTests.length === (data?.suggestions || []).length &&
    !savedResults.length;

  const isPending = (row) =>
    Boolean(lab) &&
    filled.length > 0 &&
    !row.isGroup &&
    !row.calculated &&
    row.required !== false &&
    typedValue(row) === "";

  const catalogIdOf = new Map(
    (data?.suggestions || []).map((group) => [group.test, group.catalogId]),
  );

  const renderRow = (row, i, heading, level) => {
    const wrong = wrongValue(row);
    const flag = wrong ? null : flagOf(row);
    const check = !wrong && farOff(row);
    const item = itemOf(row);
    const machine = fromMachine(row) ? item.machineResult : null;
    const notApproved = item?.waiting && sameValue(savedOf(row), typedValue(row));
    const problem = machine ? machine.blocked || machine.alarm : null;
    const errorId = `lr-err-${i}`;
    const approval = approvalOf(row);
    const flagPill = flag ? (
      <span className={`lr-flag lr-${flag.toLowerCase()}`}>{flag}</span>
    ) : null;
    if (row.isGroup) {
      const isFolded = folded.has(heading.key);
      const inside = heading.rows;
      const filledInside = inside.filter((r) => typedValue(r) !== "").length;
      const wrongInside = inside.filter((r) => wrongValue(r) || wrongRange(r)).length;
      const flagsInside = inside.filter((r) => !wrongValue(r) && flagOf(r)).length;
      const parts = heading.category ? row.testName.split(" · ") : [row.testName];
      const tag = parts.length > 1 ? parts[0] : null;
      const title = tag ? parts.slice(1).join(" · ") : row.testName;
      return (
        <div
          className={`lr-group${heading.category ? " lr-group--category" : ""}`}
          style={{ "--lr-level": level }}
          key={`${row.testName}-${i}`}
        >
          <button
            type="button"
            className="lr-group__toggle"
            aria-expanded={!isFolded}
            onClick={() => toggleHeading(heading.key)}
          >
            <span className="lr-group__chev" aria-hidden="true">
              <Ico as={isFolded ? ChevronRight : ChevronDown} />
            </span>
            {tag ? <span className="lr-group__tag">{tag}</span> : null}
            <span className="lr-group__name">{title}</span>
            {inside.length ? (
              <span className={`lr-sec__meta${filledInside === inside.length ? " is-done" : ""}`}>
                {filledInside} of {inside.length} filled
              </span>
            ) : null}
            {isFolded && wrongInside ? (
              <span className="lr-sec__wrong">{wrongInside} to fix</span>
            ) : null}
            {isFolded && flagsInside ? (
              <span className="lr-sec__flags">{flagsInside} abnormal</span>
            ) : null}
          </button>
        </div>
      );
    }
    return (
      <div
        className={`lr-row${isPending(row) ? " lr-row--pending" : ""}${
          flag ? ` lr-row--flagged lr-row--${flag.toLowerCase()}` : ""
        }`}
        style={{ "--lr-level": level }}
        key={`${row.testName}-${i}`}
      >
        <span className="lr-name">
          {approval ? (
            <ApproveTick
              label={`Approve ${row.testName}`}
              values={[approval]}
              onTick={tickValues}
              disabled={Boolean(wrong)}
            />
          ) : null}
          {row.testName}
          {row.calculated && (
            <span className="lr-calc" title={row.formula}>
              auto
            </span>
          )}
          {isPending(row) ? <span className="lr-wait lr-wait--pending">Pending</span> : null}
          {notApproved ? (
            <span className="lr-wait">Not approved{machine ? ` · ${machine.machine}` : ""}</span>
          ) : null}
        </span>
        <span className="lr-val">
          {machine && canChangeMachine ? (
            <AnalyzerValueInput
              result={machine}
              patientName={owner?.name}
              label={`${row.testName} result`}
              className="lr-field"
              inputClassName="ar-reason-input"
              onToast={onToast}
            >
              {flagPill}
            </AnalyzerValueInput>
          ) : (
            <span className="lr-field">
              {!machine && row.inputType === "select" && row.options?.length ? (
                <select
                  className="ar-reason-input"
                  value={row.value}
                  aria-label={`${row.testName} result`}
                  onChange={(e) => patch(i, { value: e.target.value })}
                >
                  <option value="">—</option>
                  {row.options.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className={`ar-reason-input${wrong ? " lr-invalid" : ""}`}
                  inputMode={row.inputType === "text" ? "text" : "decimal"}
                  placeholder={row.calculated ? "worked out" : "—"}
                  value={row.value}
                  readOnly={row.calculated || Boolean(machine)}
                  aria-label={`${row.testName} result`}
                  aria-invalid={wrong ? true : undefined}
                  aria-describedby={wrong ? errorId : undefined}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (needsNumber(row) && !NUMBER_CHARS.test(next)) return;
                    patch(i, { value: next });
                  }}
                />
              )}
              {!machine && !row.calculated && String(row.value ?? "").trim() !== "" ? (
                <button
                  type="button"
                  className="lr-clear"
                  aria-label={`Clear ${row.testName} value`}
                  onClick={() => patch(i, { value: "", valueText: "" })}
                >
                  Clear
                </button>
              ) : null}
              {flagPill}
            </span>
          )}
          {check ? (
            <span className="lr-err lr-err--check" role="status">
              Check this value — far outside the usual range
            </span>
          ) : null}
          {problem ? (
            <span className="lr-err lr-err--check" role="status">
              {problem}
            </span>
          ) : null}
          {wrong ? (
            <span className="lr-err" id={errorId} role="alert">
              {wrong}
            </span>
          ) : null}
        </span>
        {row.locked ? (
          <span className="lr-unit lr-fixed">{row.unit || "—"}</span>
        ) : (
          <input
            className="ar-reason-input lr-unit"
            placeholder="unit"
            value={row.unit}
            onChange={(e) => patch(i, { unit: e.target.value })}
          />
        )}
        {row.locked ? (
          <span className="lr-ref lr-fixed">
            {isLongRange(row.refRange) ? (
              <InfoTip trigger={row.refRange}>
                <span className="lr-range-full">{row.refRange.trim()}</span>
              </InfoTip>
            ) : (
              row.refRange || "no range"
            )}
          </span>
        ) : (
          <span className="lr-refbox">
            <input
              className={`ar-reason-input lr-ref${wrongRange(row) ? " lr-invalid" : ""}`}
              placeholder="e.g. 0.7 - 1.3"
              value={row.refRange}
              aria-label={`${row.testName} reference range`}
              aria-invalid={wrongRange(row) || undefined}
              onChange={(e) => {
                const next = e.target.value;
                if (!RANGE_CHARS.test(next) || next.length > MAX_RANGE_CHARS) return;
                patch(i, { refRange: next });
              }}
            />
            {wrongRange(row) ? (
              <span className="lr-err" role="alert">
                Like 0.7 - 1.3, &lt;5 or &gt;40
              </span>
            ) : null}
          </span>
        )}
        <button
          type="button"
          className="jb-remove"
          title="Remove this test"
          aria-label={`Remove ${row.testName}`}
          onClick={() => {
            setRows(list.filter((_, idx) => idx !== i));
            if (row.panelName) {
              const back = machine ? row : { ...row, value: "", valueText: "" };
              setRest([...rest, back]);
            }
          }}
        >
          <Ico as={X} />
        </button>
      </div>
    );
  };

  const orderedTests = (data?.suggestions || []).map((g) => g.test);
  const sectionKeys = [
    ...orderedTests,
    ...[...new Set(list.map((r) => r.panelName || ""))].filter((k) => !orderedTests.includes(k)),
  ];
  const sections = sectionKeys
    .map((key) => {
      const indexes = shown
        .map((r, i) => ((r.panelName || "") === key ? i : -1))
        .filter((i) => i >= 0);
      const valueRows = indexes.map((i) => shown[i]).filter((r) => !r.isGroup);
      return {
        key: key || "other",
        title: key || "Other values",
        asFile: fileTests.includes(key),
        indexes,
        rest: rest.filter((r) => (r.panelName || "") === key),
        total: valueRows.length,
        filled: valueRows.filter(
          (r) => String(r.value).trim() !== "" || (r.valueText || "").trim() !== "",
        ).length,
        approvals: [
          ...new Map(
            valueRows
              .map(approvalOf)
              .filter(Boolean)
              .map((value) => [value.key, value]),
          ).values(),
        ],
        pending: valueRows.filter(isPending).length,
        flags: valueRows.filter((r) => !wrongValue(r) && flagOf(r)).length,
        wrong: valueRows.filter((r) => wrongValue(r) || wrongRange(r)).length,
        check: valueRows.filter((r) => !wrongValue(r) && farOff(r)).length,
      };
    })
    .filter(
      (sec) =>
        sec.asFile || sec.indexes.length || sec.rest.length || orderedTests.includes(sec.title),
    );
  const wrongCount = uniqueFields(shown).filter(
    (r) => !r.isGroup && (wrongValue(r) || wrongRange(r)),
  ).length;
  const allOpen = !sections.some((sec) => closed.has(sec.key));
  const addRow = (added) => {
    const sameName = (r) => !r.isGroup && nameKey(r.testName) === nameKey(added.testName);
    const onForm = list.find(sameName);
    const optional = onForm ? null : rest.find(sameName);
    if (optional) {
      setRows(inPlace([...list, withTypedTwin(optional, list)]));
      setRest(rest.filter((r) => r !== optional));
    } else if (!onForm) {
      setRows([...list, { ...added, valueText: "", panelName: "" }]);
    }
    const home = onForm || optional || { panelName: "" };
    setFolded(new Set());
    setClosed(new Set([...closed].filter((key) => key !== (home.panelName || "other"))));
    setAlreadyOn(
      onForm ? `${onForm.testName} is already under ${onForm.panelName || "Other values"}.` : null,
    );
  };
  const toggleHeading = (key) => {
    const next = new Set(folded);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setFolded(next);
  };
  const rowsUnder = (section) => {
    const rowsOf = section.indexes.map((i) => shown[i]);
    const heads = headingsOf(rowsOf);
    const keyOf = (at) => `${section.key}|${fieldKey(rowsOf[at])}`;
    const headingAts = rowsOf.map((r, at) => (r.isGroup ? at : -1)).filter((at) => at >= 0);
    return {
      groupKeys: headingAts.map(keyOf),
      outerKeys: headingAts.filter((at) => !heads[at].owners.length).map(keyOf),
      entries: section.indexes
        .map((i, at) => ({
          i,
          level: heads[at].owners.length,
          hidden: heads[at].owners.some((owner) => folded.has(keyOf(owner))),
          heading: rowsOf[at].isGroup
            ? {
                key: keyOf(at),
                category: heads[at].category,
                rows: rowsOf.filter((r, other) => !r.isGroup && heads[other].owners.includes(at)),
              }
            : null,
        }))
        .filter((entry) => !entry.hidden),
    };
  };
  const setGroupsOpen = ({ groupKeys, outerKeys }, open) => {
    const others = [...folded].filter((key) => !groupKeys.includes(key));
    setFolded(new Set(open ? others : [...others, ...outerKeys]));
  };
  const toggleSection = (key) => {
    const next = new Set(closed);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setClosed(next);
  };

  if (isLoading) return <LoadingRows type="table" label="Loading the results form" />;

  if (loadError && !data)
    return (
      <div className="empty-note" role="alert">
        {loadError.response?.status === 404
          ? "This order is no longer on the list."
          : loadError.response?.status === 403
            ? loadError.response.data?.error || "You cannot enter values for this test."
            : "Could not load the results form."}{" "}
        <button type="button" className="st-btn st-btn-g" onClick={() => refetch()}>
          Try again
        </button>
      </div>
    );

  if (onlyFiles)
    return (
      <div className="lr">
        <ResultSummary progress={progress} />
        <p className="lr-asfile">
          {fileTests.join(", ")}: the result comes as a report file — upload it here. No values to
          type.
        </p>
        {onFinish ? (
          <FinishWithoutRest
            progress={progress}
            patient={owner}
            busy={finishing}
            onFinish={onFinish}
          />
        ) : null}
      </div>
    );

  const saveLabel = save.isPending
    ? "Saving…"
    : wrongCount
      ? `Fix ${countOf(wrongCount, "value")} before saving`
      : !unsavedChanges
        ? savedResults.length
          ? "All values saved"
          : "Type a value to save — or upload the report"
        : lab
          ? "Save"
          : filled.length
            ? `Save ${countOf(filled.length, "result")}${
                toClear.length ? ` · clear ${toClear.length}` : ""
              }`
            : `Clear ${countOf(toClear.length, "saved value")}`;

  return (
    <div className="lr">
      <ResultSummary progress={progress} />
      {sections.length > 1 ? (
        <div className="lr-secbar">
          <span>
            {sections.length} tests · {countOf(filled.length, "value")} filled
          </span>
          <button
            type="button"
            className="lr-secbar__btn"
            onClick={() => setClosed(allOpen ? new Set(sections.map((sec) => sec.key)) : new Set())}
          >
            {allOpen ? "Close all" : "Open all"}
          </button>
        </div>
      ) : null}
      {usesPatient ? (
        <p className={missingPatient.length ? "lr-patient lr-patient--missing" : "lr-patient"}>
          {missingPatient.length
            ? `Some results are worked out from the patient's details, but ${missingPatient.join(", ")} is not recorded — those stay blank. Record it (weight comes from today's vitals) and reopen this form.`
            : `Worked out using age ${patient.age}, ${patient.female ? "female" : "male"}${
                patient.weight != null ? `, weight ${patient.weight} kg (today's vitals)` : ""
              }.`}
        </p>
      ) : null}
      {sections.map((section) => {
        const isOpen = !closed.has(section.key);
        const groups = rowsUnder(section);
        const groupsOpen = !groups.groupKeys.some((key) => folded.has(key));
        const panelId = `lr-sec-${section.key.replace(/[^a-z0-9]/gi, "-")}`;
        return (
          <section
            className={`lr-sec${isOpen ? " is-open" : ""}`}
            key={section.key}
            ref={section.key === focusTest ? focusSection : undefined}
          >
            <div className={section.approvals.length ? "lr-sec__bar" : undefined}>
              {section.approvals.length ? (
                <ApproveTick
                  label={`Approve every value of ${section.title}`}
                  values={section.approvals}
                  onTick={tickValues}
                />
              ) : null}
              <button
                type="button"
                className="lr-sec__head"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => toggleSection(section.key)}
              >
                <span className="lr-sec__chev" aria-hidden="true">
                  <Ico as={isOpen ? ChevronDown : ChevronRight} />
                </span>
                <span className="lr-sec__name">{section.title}</span>
                <span
                  className={`lr-sec__meta${section.total && section.filled === section.total ? " is-done" : ""}`}
                >
                  {section.asFile
                    ? "report file"
                    : section.total
                      ? `${section.filled} of ${section.total} filled`
                      : "no fields"}
                </span>
                {section.pending ? (
                  <span className="lr-wait lr-wait--pending">{section.pending} pending</span>
                ) : null}
                {section.wrong ? (
                  <span className="lr-sec__wrong">{section.wrong} to fix</span>
                ) : null}
                {section.check ? (
                  <span className="lr-sec__check">{section.check} to check</span>
                ) : null}
                {section.flags ? (
                  <span className="lr-sec__flags">{section.flags} abnormal</span>
                ) : null}
              </button>
            </div>
            {isOpen ? (
              <div id={panelId} className="lr-sec__body">
                {canSetUpReport && catalogIdOf.get(section.key) ? (
                  <ReportSetupBar
                    catalogId={catalogIdOf.get(section.key)}
                    name={section.title}
                    asFile={section.asFile}
                    linked={section.indexes.some((i) => shown[i].locked)}
                  />
                ) : null}
                {section.asFile ? (
                  <p className="lr-asfile">The result comes as a report file — upload it here.</p>
                ) : null}
                {groups.groupKeys.length > 1 ? (
                  <div className="lr-groupbar">
                    <span>{countOf(groups.groupKeys.length, "group")}</span>
                    <button
                      type="button"
                      className="lr-secbar__btn"
                      onClick={() => setGroupsOpen(groups, !groupsOpen)}
                    >
                      {groupsOpen ? "Close all groups" : "Open all groups"}
                    </button>
                  </div>
                ) : null}
                {section.indexes.length ? (
                  <div className="lr-head">
                    <span>Test</span>
                    <span>Value</span>
                    <span>Unit</span>
                    <span>Reference</span>
                    <span />
                  </div>
                ) : !section.asFile ? (
                  <p className="lr-sec__empty">
                    No result fields for this test yet — add a value with “Add a test” below, or
                    upload the report.
                  </p>
                ) : null}
                {groups.entries.map(({ i, heading, level }) =>
                  renderRow(shown[i], i, heading, level),
                )}
                {section.rest.length > 0 && (
                  <Dropdown
                    className="lr-more"
                    value=""
                    ariaLabel={`Add back a field of ${section.title}`}
                    placeholder={`+ Add back (${section.rest.length})`}
                    options={section.rest.map((r) => ({
                      value: r.testName,
                      label: `${r.testName}${r.unit ? ` (${r.unit})` : ""}`,
                    }))}
                    onChange={(name) => {
                      const picked = section.rest.find((r) => r.testName === name);
                      if (!picked) return;
                      setRows(inPlace([...list, withTypedTwin(picked, list)]));
                      setRest(rest.filter((r) => r !== picked));
                      setFolded(new Set());
                    }}
                  />
                )}
              </div>
            ) : null}
          </section>
        );
      })}

      <AddRow onAdd={addRow} />
      {alreadyOn ? (
        <span className="lr-foot__note" role="status">
          {alreadyOn}
        </span>
      ) : null}

      {toClear.length > 0 && !save.isPending ? (
        <span className="lr-foot__note lr-foot__note--warn" role="status">
          Saving removes {toClear.join(", ")} from {lab ? "these" : "this patient's"} results.
        </span>
      ) : null}
      {machineOff.length > 0 ? (
        <span className="lr-foot__note lr-foot__note--warn" role="status">
          Will not be approved: {machineOff.map((r) => r.testName).join(", ")}.
        </span>
      ) : null}
      {save.data?.skipped?.length && !save.isPending ? (
        <span className="lr-foot__note lr-foot__note--warn" role="alert">
          Not saved: {save.data.skipped.join(", ")} — already reported today from another source, so
          it was not overwritten.
        </span>
      ) : null}
      <LabResultsFooter
        dock={dock}
        target={{ orderId, caseNo }}
        patient={owner}
        data={data}
        saveLabel={saveLabel}
        saving={save.isPending || savingMachine}
        canSave={!save.isPending && !savingMachine && unsavedChanges && wrongCount === 0}
        onSave={startSave}
        printNext={printNext}
        onPrintNext={setPrintNext}
        wrongCount={wrongCount}
        unsaved={unsavedChanges}
        unsavedNames={unsavedNames}
        toApprove={toApprove}
        picked={picked}
        canApprove={canApprove}
        onPickedDone={() => setTicks(new Set())}
        approveBody={{ ...body, machineIds, fingerprint: data?.report?.fingerprint ?? null }}
        clearing={lab ? clearing.map((r) => r.testName) : []}
        missing={missing}
        progress={progress}
        finishing={finishing}
        onFinish={onFinish}
        onApproved={onApproved}
      />

      <ConfirmModal
        open={checking && toCheck.length > 0}
        variant="brand"
        title={toCheck.length === 1 ? "Is this value correct?" : "Are these values correct?"}
        message={
          <>
            {owner?.name ? (
              <>
                <strong>{owner.name}</strong>
                {owner.fileNo ? ` (${owner.fileNo})` : ""}
                <br />
              </>
            ) : null}
            Far outside the usual range:
            <ul className="lr-confirm">
              {toCheck.map((r) => (
                <li key={r.testName}>
                  {r.testName}:{" "}
                  <strong>
                    {typedValue(r)} {r.unit}
                  </strong>
                  {r.refRange ? ` (usual ${r.refRange})` : ""}
                </li>
              ))}
            </ul>
            Check the analyzer or printout before saving.
          </>
        }
        cancelLabel="Go back and correct"
        confirmLabel={
          toCheck.length === 1 ? "Value is correct — save" : "Values are correct — save"
        }
        onCancel={() => {
          setChecking(false);
          setPrintNext(false);
        }}
        onConfirm={() => {
          setChecking(false);
          submit();
        }}
      />
    </div>
  );
}

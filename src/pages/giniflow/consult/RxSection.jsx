import {
  Check,
  ChevronDown,
  ChevronUp,
  CirclePause,
  CirclePlus,
  CircleStop,
  ClipboardPaste,
  GripVertical,
  Pencil,
  Pill,
  RefreshCw,
  Stethoscope,
  TriangleAlert,
  X,
} from "lucide-react";
import LoadingRows from "../../../components/giniflow/LoadingRows.jsx";
import Ico from "../../../components/giniflow/Ico";
import SectionTitle from "../../../components/giniflow/SectionTitle";
import StationSelect from "../../../components/giniflow/StationSelect";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  usePrescription,
  useAddItem,
  useUpdateItem,
  useDeleteItemPermanently,
  usePauseItem,
  useResumeItem,
  useStopItem,
  useMoveItem,
  useResetRxOrder,
  useMedicineSearch,
  useRequestMedicine,
  useDecideItem,
  useParsePaste,
} from "../../../queries/hooks/useGiniflowPrescription";
import { VoiceBar, VoiceButton } from "../../../components/giniflow/VoiceInput";
import InteractionPanel from "./InteractionPanel";
import RemarksField from "../../../components/giniflow/RemarksField";
import DoseTimesField, {
  cleanTimes,
  clockOrTiming,
  fitTimes,
  timesOfItem,
} from "../../../components/giniflow/DoseTimesField";
import ConfirmModal from "../../../components/ui/ConfirmModal";
import Dropdown from "../../../components/ui/Dropdown";
import { timeText } from "../../../components/ui/TimePicker";
import useDismissOnOutside from "../../../hooks/useDismissOnOutside";
import useSortableRows from "../../../hooks/useSortableRows";
import { extractDose } from "../../../lib/medName";
import { dosesFor, DEFAULT_TIMINGS } from "../../../../shared/giniflowMedTiming.js";
import { MEDICINE_TYPES, medicineTypeFor } from "../../../../shared/medicineTypes.js";
import TextArea from "../../../components/ui/TextArea.jsx";
import { formatDate } from "../../../../shared/dateFormat.js";

// Prescription — gini-doctor-final.html `s-rx` (which is where
// gini-prescription-v2.html's mechanics were merged).
//
// Nothing here reaches the patient's chart until Finalize: every edit lands in
// the draft. A consultation interrupted by a phone call loses nothing.

export const TIMINGS = [
  // Seeding reads `when_to_take` back off the patient's medicines, and those
  // two values live there — without them a seeded row shows a slot the picker
  // cannot display or clear.
  ["fasting", "Empty stomach"],
  ["before_breakfast", "Before breakfast"],
  ["with_breakfast", "With breakfast"],
  ["after_breakfast", "After breakfast"],
  ["before_lunch", "Before lunch"],
  ["with_lunch", "With lunch"],
  ["after_lunch", "After lunch"],
  ["evening", "Evening"],
  ["before_dinner", "Before dinner"],
  ["with_dinner", "With dinner"],
  ["after_dinner", "After dinner"],
  ["bedtime", "At bedtime"],
  ["with_meals", "With meals"],
  ["sos", "As needed (SOS)"],
  ["any_time", "Any time"],
];

const FREQUENCIES = [
  "OD",
  "BD",
  "TDS",
  "QID",
  "SOS",
  "PRN",
  "Immediate",
  "Alternate day",
  "Weekly",
  "Fortnightly",
];

// BD is two doses and TDS three, so the timing is a set, not a value. The
// picker offers every slot and says how many the frequency asks for; picking a
// frequency fills in the usual ones so the common case stays one click.
function TimingPicker({ value, frequency, onChange, disabled, chipRef, invalid }) {
  const chosen = value || [];
  const need = frequency ? dosesFor(frequency) : null;
  const toggle = (key) =>
    onChange(chosen.includes(key) ? chosen.filter((k) => k !== key) : [...chosen, key]);

  return (
    <div className="rx-timings">
      <span className="rx-timings__head">
        Timing
        <em>
          {need === null ? `${chosen.length} chosen` : `${chosen.length} of ${need}`}
          {need !== null && chosen.length > need ? " — more than the frequency" : ""}
        </em>
      </span>
      <div className="rx-timings__chips" aria-invalid={invalid || undefined}>
        {TIMINGS.map(([k, l], i) => (
          <button
            type="button"
            key={k}
            ref={i === 0 ? chipRef : undefined}
            disabled={disabled}
            aria-pressed={chosen.includes(k)}
            className={`tst-chip${chosen.includes(k) ? " on" : ""}`}
            onClick={() => toggle(k)}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

const withDefaultTimings = (prev, frequency) => ({
  ...prev,
  frequency,
  timingCategories: prev.timingCategories?.length
    ? prev.timingCategories
    : DEFAULT_TIMINGS[frequency] || [],
});

const timingsOf = (item) =>
  item.timing_categories?.length
    ? item.timing_categories
    : item.timing_category
      ? [item.timing_category]
      : [];

// Weekly and fortnightly are how OFTEN a medicine is taken, not when in the
// day — they are offered on Frequency. They stay in the label map so a draft
// that already carries one still reads as itself.
const TIMING_LABEL = {
  ...Object.fromEntries(TIMINGS),
  weekly: "Weekly",
  fortnightly: "Fortnightly",
};

// gini-doctor-final.html s-rx, verbatim. Voice dictates into the search box
// today; the parser that would act on these is §4b step 3.
const RX_VOICE_EXAMPLES = [
  "Increase Atchol to 40mg",
  "Add Fenofibrate 145mg once daily with lunch",
  "Stop Montair",
  "Pause Lipaglyn 2 weeks",
];

const CHANGE_CHIP = {
  new: { cls: "ch-new", label: "Added this visit", icon: CirclePlus },
  changed: { cls: "ch-changed", label: "Changed", icon: RefreshCw },
  paused: { cls: "ch-paused", label: "On hold", icon: CirclePause },
  stopped: { cls: "ch-stopped", label: "Stopped", icon: CircleStop },
};

const HOLD_OPTIONS = [
  ["1", "1 week"],
  ["2", "2 weeks"],
  ["4", "4 weeks"],
  ["6", "6 weeks"],
  ["8", "8 weeks"],
  ["12", "12 weeks"],
  ["next_visit", "Until next visit"],
  ["indefinite", "Until the doctor resumes it"],
];

const HOLD_DROPDOWN_OPTIONS = HOLD_OPTIONS.map(([value, label]) => ({ value, label }));

// The reason travels to the patient app, which shows it on the held medicine.
const holdRequest = (choice, reason = "") => ({
  ...(choice === "next_visit" || choice === "indefinite"
    ? { until: choice }
    : { until: "date", weeks: Number(choice) }),
  reason: reason.trim() || null,
});

const holdPeriodLabel = (item) => {
  if (item.hold_until === "indefinite") return "On hold until resumed";
  if (item.hold_until === "next_visit")
    return item.resume_on
      ? `On hold until next visit (${dateText(item.resume_on)})`
      : "On hold until next visit";
  return item.resume_on ? `On hold until ${dateText(item.resume_on)}` : "On hold";
};

const holdLabel = (item) =>
  item.hold_reason ? `${holdPeriodLabel(item)} — ${item.hold_reason}` : holdPeriodLabel(item);

const dateText = (iso) => formatDate(iso);

const plainOptions = (values) => values.map((value) => ({ value, label: value }));
const FREQUENCY_OPTIONS = plainOptions(FREQUENCIES);
const ROUTE_OPTIONS = plainOptions(["Oral", "SC", "IM", "IV", "Topical", "Inhaled"]);
const MEDICINE_TYPE_OPTIONS = plainOptions(MEDICINE_TYPES);
const NOT_CHOSEN = { value: "", label: "—" };

function RxSelectField({ label, ...props }) {
  const id = useId();
  return (
    <div className="rx-fld">
      <label id={`${id}-label`} htmlFor={id}>
        {label}
      </label>
      <StationSelect id={id} {...props} />
    </div>
  );
}

function RowEditor({
  item,
  onSave,
  onAutoSave,
  autoSaveMs,
  onDirty,
  flushRef,
  onCancel,
  onPause,
  onStop,
}) {
  const [form, setForm] = useState(() => ({
    dose: item.dose || "",
    frequency: item.frequency || "",
    timingCategories: timingsOf(item),
    timesOfDay: timesOfItem(item),
    duration: item.duration || "",
    reason: item.reason || "",
    patientInstruction: item.patient_instruction || "",
    route: item.route || "Oral",
    form: medicineTypeFor({ form: item.form, name: item.medicine_name }),
  }));
  const [stopping, setStopping] = useState(false);
  const [holdFor, setHoldFor] = useState("2");
  const [holdReason, setHoldReason] = useState("");
  const [stopReason, setStopReason] = useState("");
  const set = (f) => (e) => setForm((p) => ({ ...p, [f]: e.target.value }));
  const patchOf = (value) => ({
    ...value,
    timingCategories: value.timingCategories,
    timesOfDay: cleanTimes(value.timesOfDay),
  });
  const formKey = JSON.stringify(form);
  const [savedKey, setSavedKey] = useState(formKey);
  const [sending, setSending] = useState(false);
  const inFlight = useRef(null);
  const dirty = formKey !== savedKey;

  const send = async () => {
    await inFlight.current?.catch(() => {});
    setSending(true);
    const request = onAutoSave(patchOf(form));
    inFlight.current = request;
    try {
      await request;
      setSavedKey(formKey);
    } finally {
      if (inFlight.current === request) inFlight.current = null;
      setSending(false);
    }
  };
  const sendRef = useRef(send);
  sendRef.current = send;

  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);
  useEffect(() => () => onDirty?.(false), [onDirty]);

  useEffect(() => {
    if (!flushRef) return undefined;
    flushRef.current = dirty ? () => sendRef.current() : null;
    return () => {
      flushRef.current = null;
    };
  }, [dirty, flushRef]);

  useEffect(() => {
    if (!autoSaveMs || !dirty || sending) return undefined;
    const timer = setTimeout(() => sendRef.current().catch(() => {}), autoSaveMs);
    return () => clearTimeout(timer);
  }, [formKey, dirty, sending, autoSaveMs]);

  return (
    <div className="rx-edit">
      <div className="rx-grid">
        <RxSelectField
          label="Medicine type"
          value={form.form}
          options={[NOT_CHOSEN, ...MEDICINE_TYPE_OPTIONS]}
          onChange={(type) => setForm((p) => ({ ...p, form: type }))}
        />
        <label>
          Dose
          <input className="cp-inp" value={form.dose} onChange={set("dose")} />
        </label>
        <RxSelectField
          label="Frequency"
          value={form.frequency}
          placeholder={form.frequency || "—"}
          options={[NOT_CHOSEN, ...FREQUENCY_OPTIONS]}
          onChange={(frequency) =>
            setForm((p) => ({
              ...withDefaultTimings(p, frequency),
              timesOfDay: fitTimes(p.timesOfDay, frequency),
            }))
          }
        />
        <RxSelectField
          label="Route"
          value={form.route}
          placeholder={form.route}
          options={ROUTE_OPTIONS}
          onChange={(route) => setForm((p) => ({ ...p, route }))}
        />
        <label>
          Duration
          <input className="cp-inp" value={form.duration} onChange={set("duration")} />
        </label>
      </div>
      <TimingPicker
        value={form.timingCategories}
        frequency={form.frequency}
        onChange={(timingCategories) => setForm((p) => ({ ...p, timingCategories }))}
      />
      <DoseTimesField
        value={form.timesOfDay}
        frequency={form.frequency}
        timingCategories={form.timingCategories}
        onChange={(timesOfDay) => setForm((p) => ({ ...p, timesOfDay }))}
      />
      <RemarksField value={form.reason} onChange={(reason) => setForm((p) => ({ ...p, reason }))} />
      <label className="rx-wide">
        Patient instruction
        <input
          className="cp-inp"
          value={form.patientInstruction}
          onChange={set("patientInstruction")}
        />
      </label>

      {stopping ? (
        <div className="rx-stop">
          {/* A stop carries its reason: the pharmacy and the patient both see
              this medicine disappear, and both deserve to know why. */}
          <input
            className="cp-inp"
            autoFocus
            placeholder="Why is this being stopped?"
            value={stopReason}
            onChange={(e) => setStopReason(e.target.value)}
          />
          <button
            type="button"
            className="btn-sm on"
            disabled={!stopReason.trim()}
            onClick={() => onStop(stopReason.trim())}
          >
            Stop it
          </button>
          <button type="button" className="btn-sm" onClick={() => setStopping(false)}>
            Cancel
          </button>
        </div>
      ) : (
        <div className="rx-acts">
          <button type="button" className="btn-sm on" onClick={() => onSave(patchOf(form))}>
            Save
          </button>
          <button type="button" className="btn-sm" onClick={onCancel}>
            Cancel
          </button>
          {/* Pause and stop are different clinical acts: a pause keeps the
              medicine and a resume date, a stop ends it. */}
          <div className="ep-pause-wrap" role="group" aria-label="Hold this medicine">
            <StationSelect
              className="st-dd--hold"
              value={holdFor}
              options={HOLD_DROPDOWN_OPTIONS}
              onChange={setHoldFor}
              ariaLabel="How long to hold for"
            />
            <input
              type="text"
              className="ep-pause-reason"
              value={holdReason}
              onChange={(e) => setHoldReason(e.target.value)}
              placeholder="Reason (optional, shown to patient)"
              aria-label="Reason for holding"
              maxLength={300}
            />
            <button
              type="button"
              className="btn-sm ep-pause"
              onClick={() => onPause(holdRequest(holdFor, holdReason))}
            >
              Hold
            </button>
          </div>
          <button type="button" className="btn-sm ep-stop" onClick={() => setStopping(true)}>
            Stop
          </button>
        </div>
      )}
    </div>
  );
}

function AddMedicine({ visitId, onAdd, onClose, initialQuery = "" }) {
  const [query, setQuery] = useState(initialQuery);
  const [debounced, setDebounced] = useState("");
  const [picked, setPicked] = useState(null);
  const [form, setForm] = useState({
    dose: "",
    frequency: "OD",
    timingCategories: DEFAULT_TIMINGS.OD,
    timesOfDay: [],
    reason: "",
    form: "",
  });
  const [typePicked, setTypePicked] = useState(false);
  const [tried, setTried] = useState(false);
  const typeRef = useRef(null);
  const searchRef = useRef(null);
  const doseRef = useRef(null);
  const timingRef = useRef(null);
  const timingsNeeded = dosesFor(form.frequency);
  const timingsChosen = form.timingCategories?.length || 0;
  const timingWord = (n) => `${n} timing${n === 1 ? "" : "s"}`;
  const timingProblem =
    timingsChosen < timingsNeeded
      ? `${form.frequency} needs ${timingWord(timingsNeeded)} — choose ${timingsNeeded - timingsChosen} more`
      : timingsChosen > timingsNeeded
        ? `${form.frequency} needs ${timingWord(timingsNeeded)} — remove ${timingsChosen - timingsNeeded}`
        : null;
  const missing = [
    !form.form && { key: "type", label: "Choose the medicine type", ref: typeRef },
    !picked && { key: "medicine", label: "Pick the medicine from the list", ref: searchRef },
    !form.dose.trim() && { key: "dose", label: "Enter the dose", ref: doseRef },
    timingProblem && { key: "timing", label: timingProblem, ref: timingRef },
  ].filter(Boolean);
  const invalid = (key) => tried && missing.some((m) => m.key === key);
  const submit = () => {
    setTried(true);
    if (missing.length) {
      missing[0].ref.current?.focus();
      return;
    }
    onAdd({
      medicineName: picked.name,
      composition: picked.composition,
      drugClass: picked.drugClass,
      changeType: "new",
      ...form,
      dose: form.dose.trim(),
      timingCategories: form.timingCategories,
      timesOfDay: cleanTimes(form.timesOfDay),
    });
  };
  const { data, isFetching } = useMedicineSearch(debounced);
  const request = useRequestMedicine();
  const typeOf = (name, saved) => (typePicked ? form.form : medicineTypeFor({ form: saved, name }));
  const [resultsOpen, setResultsOpen] = useState(true);
  const comboRef = useRef(null);
  const showResults = resultsOpen && !picked && debounced.length >= 2;
  const closeResults = useCallback(() => setResultsOpen(false), []);
  useDismissOnOutside(comboRef, closeResults, showResults);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query), 250);
    return () => clearTimeout(id);
  }, [query]);

  return (
    <div className="rx-add">
      <div className="cn-head">Add a medicine</div>
      <div className="rx-search-row">
        <StationSelect
          triggerRef={typeRef}
          className="rx-type-select"
          ariaLabel="Medicine type"
          aria-invalid={invalid("type") || undefined}
          placeholder="Type"
          options={[{ value: "", label: "Type" }, ...MEDICINE_TYPE_OPTIONS]}
          value={form.form}
          onChange={(type) => {
            setForm((p) => ({ ...p, form: type }));
            setTypePicked(!!type);
          }}
        />
        <div
          className="rx-combo"
          ref={comboRef}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || !showResults) return;
            e.stopPropagation();
            closeResults();
          }}
          onBlur={(e) => {
            if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) closeResults();
          }}
        >
          <input
            ref={searchRef}
            className="cp-inp"
            autoFocus
            autoComplete="off"
            aria-label="Medicine"
            aria-invalid={invalid("medicine") || undefined}
            placeholder="Search — brand or molecule"
            value={picked ? picked.name : query}
            onFocus={() => setResultsOpen(true)}
            onClick={() => setResultsOpen(true)}
            onChange={(e) => {
              setPicked(null);
              setQuery(e.target.value);
              setResultsOpen(true);
            }}
          />
          {showResults && (
            <div className="rx-results">
              {isFetching && <div className="cn-empty">Searching…</div>}
              {(data?.results || []).map((r) => {
                const type = medicineTypeFor({ form: r.form, name: r.name });
                return (
                  <button
                    type="button"
                    key={r.name}
                    className="rx-result"
                    onClick={() => {
                      setPicked(r);
                      const dose = extractDose(r.name) || extractDose(query);
                      setForm((p) => ({
                        ...p,
                        dose: p.dose || dose || "",
                        form: typeOf(r.name, r.form),
                      }));
                    }}
                  >
                    <span className="rx-result__name">
                      {type && <span className="rx-type">{type}</span>}
                      <strong>{r.name}</strong>
                    </span>
                    <em>
                      {r.composition || r.drugClass || "—"}
                      {r.timesPrescribed ? ` · prescribed ${r.timesPrescribed}×` : ""}
                    </em>
                    {r.stock ? (
                      <span className={`rx-result__stock ${r.stock.out ? "rx-out" : "rx-ok"}`}>
                        {r.stock.out ? "Out of stock" : `${r.stock.qty} in stock`}
                      </span>
                    ) : (
                      <span className="rx-result__stock rx-unknown">stock —</span>
                    )}
                  </button>
                );
              })}
              {!isFetching && (data?.results || []).length === 0 && (
                <div className="cn-empty">Nothing matched.</div>
              )}
              {!isFetching &&
                !(data?.results || []).some(
                  (r) => r.name.toLowerCase() === debounced.trim().toLowerCase(),
                ) && (
                  <button
                    type="button"
                    className="rx-result rx-result--add"
                    onClick={() => {
                      const name = debounced.trim();
                      request.mutate({ medicineName: name, visitId: visitId || null });
                      setPicked({ name, composition: null, drugClass: null, stock: null });
                      const dose = extractDose(name);
                      setForm((p) => ({
                        ...p,
                        dose: p.dose || dose || "",
                        form: typeOf(name),
                      }));
                    }}
                  >
                    <span className="rx-result__name">
                      <strong>+ Add “{debounced.trim()}”</strong>
                    </span>
                    <em>not in our list — the pharmacy will be told it is needed</em>
                    <span className="rx-result__stock rx-unknown">stock —</span>
                  </button>
                )}
            </div>
          )}
        </div>
        {/* The prototype's icon-only mic: "Say the medicine name and dose". */}
        <VoiceButton
          title="Say the medicine name and dose"
          onText={(text) => {
            setPicked(null);
            setQuery(text);
            setResultsOpen(true);
          }}
        />
        {!picked && (
          <button type="button" className="btn-sm" onClick={onClose}>
            Cancel
          </button>
        )}
      </div>
      {(picked || typePicked) && (
        <>
          {picked && (request.isPending || request.isSuccess || request.isError) ? (
            <div className="cn-empty" role="status">
              {request.isPending
                ? "Telling the pharmacy…"
                : request.isSuccess
                  ? `Pharmacy told: “${picked.name}” is needed in stock.`
                  : "The pharmacy could not be told. Add it to the prescription and tell them directly."}
            </div>
          ) : null}
          <div className="rx-grid">
            <label>
              Dose
              <input
                ref={doseRef}
                className="cp-inp"
                autoFocus={!!picked}
                aria-invalid={invalid("dose") || undefined}
                value={form.dose}
                onChange={(e) => setForm((p) => ({ ...p, dose: e.target.value }))}
              />
            </label>
            <RxSelectField
              label="Frequency"
              value={form.frequency}
              options={FREQUENCY_OPTIONS}
              onChange={(frequency) =>
                setForm((p) => ({
                  ...p,
                  frequency,
                  timingCategories: DEFAULT_TIMINGS[frequency] || [],
                  timesOfDay: fitTimes(p.timesOfDay, frequency),
                }))
              }
            />
          </div>
          <TimingPicker
            value={form.timingCategories}
            frequency={form.frequency}
            chipRef={timingRef}
            invalid={invalid("timing")}
            onChange={(timingCategories) => setForm((p) => ({ ...p, timingCategories }))}
          />
          <DoseTimesField
            value={form.timesOfDay}
            frequency={form.frequency}
            timingCategories={form.timingCategories}
            onChange={(timesOfDay) => setForm((p) => ({ ...p, timesOfDay }))}
          />
          <RemarksField
            value={form.reason}
            onChange={(reason) => setForm((p) => ({ ...p, reason }))}
          />
          {tried && missing.length > 0 && (
            <div className="rx-add-err" role="alert">
              <strong>Fix these before adding:</strong>
              <ul>
                {missing.map((m) => (
                  <li key={m.key}>
                    <button type="button" onClick={() => m.ref.current?.focus()}>
                      {m.label}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="rx-acts">
            <button type="button" className="btn-sm on" onClick={submit}>
              + Add to prescription
            </button>
            <button type="button" className="btn-sm" onClick={onClose}>
              Cancel
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// Paste a prescription and have the draft fill itself.
// docs/gini-flow/27-RX-PASTE-PLAN.md §5.
//
// Two states in one inline panel: the textarea, then the review table. Inline
// because that is this section's idiom — the teaching bar and the add form both
// open in place, and a modal here would be the only one on the screen.
//
// Nothing is saved until "Add". The rows below are a proposal held in the
// browser; the endpoint that produced them writes nothing at all.
function PastePanel({ visitId, onAdd, onCancel, adding, result, onRead, reading, error }) {
  const [text, setText] = useState("");
  const [rows, setRows] = useState(null);
  const [editing, setEditing] = useState(null);

  useEffect(() => {
    if (result) setRows(result.items.map((i, n) => ({ ...i, key: `${i.medicineName}-${n}` })));
  }, [result]);

  const keep = rows?.filter((r) => !r.discarded) || [];
  const ready = keep.filter((r) => r.matched);

  const patch = (key, fields) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...fields } : r)));

  if (!rows)
    return (
      <div className="rx-paste">
        <div className="rxp-head">
          <Ico as={ClipboardPaste} /> Paste a prescription
        </div>
        <TextArea
          className="rxp-text"
          rows={5}
          autoFocus
          value={text}
          placeholder={"Tab Atchol 40mg 1-0-1 after food x 30 days\nFenofibrate 145 OD with lunch"}
          onChange={(e) => setText(e.target.value)}
        />
        {error && <div className="rxp-err">{error}</div>}
        <div className="rxp-acts">
          <button
            type="button"
            className="btn-sm on"
            disabled={!text.trim() || reading}
            onClick={() => onRead(text.trim())}
          >
            {reading ? "Reading…" : "Read it"}
          </button>
          <button type="button" className="btn-sm" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    );

  return (
    <div className="rx-paste">
      <div className="rxp-head">
        {result.counts.read} read · {result.counts.matched} matched
        {result.counts.needsBrand ? ` · ${result.counts.needsBrand} need a brand` : ""}
        {result.counts.unreadable ? ` · ${result.counts.unreadable} not read` : ""}
      </div>

      {keep.map((r) => (
        <div className={`rxp-row${r.matched ? "" : " rxp-unmatched"}`} key={r.key}>
          <div className="rxp-ok">
            <Ico as={r.matched ? Check : TriangleAlert} />
          </div>
          <div className="rxp-main">
            <div className="rxp-name">
              {r.medicineName}
              {r.firstTimeHere && (
                <span className="rx-chip ch-proposed" title="Not prescribed here before">
                  first time here
                </span>
              )}
              {r.source === "model" && (
                <span className="rx-chip ch-adjusted" title="Read by AI, not by the rule parser">
                  AI read
                </span>
              )}
            </div>
            <div className="rxp-sub">{r.composition || (r.matched ? "—" : "no brand matched")}</div>
            {!r.matched && !!r.candidates?.length && (
              <div className="rxp-cands">
                {r.candidates.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className="btn-sm"
                    onClick={() => patch(r.key, { medicineName: c, matched: true })}
                  >
                    {c}
                  </button>
                ))}
              </div>
            )}
          </div>
          {editing === r.key ? (
            <div className="rxp-edit">
              <input
                className="cp-inp"
                value={r.dose || ""}
                placeholder="dose"
                onChange={(e) => patch(r.key, { dose: e.target.value })}
              />
              <input
                className="cp-inp"
                value={r.frequency || ""}
                placeholder="freq"
                onChange={(e) => patch(r.key, { frequency: e.target.value })}
              />
              <input
                className="cp-inp"
                value={r.timing || ""}
                placeholder="timing"
                onChange={(e) => patch(r.key, { timing: e.target.value })}
              />
              <input
                className="cp-inp"
                value={r.duration || ""}
                placeholder="duration"
                onChange={(e) => patch(r.key, { duration: e.target.value })}
              />
              <button type="button" className="btn-sm on" onClick={() => setEditing(null)}>
                Done
              </button>
            </div>
          ) : (
            <>
              <div className="rxp-col">
                {[r.dose, r.frequency].filter(Boolean).join(" ") || "—"}
              </div>
              <div className="rxp-col">{r.timing || "not set"}</div>
              <div className="rxp-col">{r.duration || "—"}</div>
            </>
          )}
          <div className="rxp-acts-row">
            <button
              type="button"
              className="ra-btn ra-edit"
              onClick={() => setEditing(editing === r.key ? null : r.key)}
            >
              {editing === r.key ? "Close" : <Ico as={Pencil} size={13} />}
            </button>
            <button
              type="button"
              className="ra-btn ra-stop"
              title="Discard this line"
              onClick={() => patch(r.key, { discarded: true })}
            >
              <Ico as={X} size={14} />
            </button>
          </div>
        </div>
      ))}

      {!!result.unreadable.length && (
        <div className="rxp-unread">
          Not read, add these by hand: {result.unreadable.map((u) => `“${u}”`).join(" · ")}
        </div>
      )}
      {result.modelFailed && (
        <div className="rxp-err">
          The AI reader did not answer, so only the lines the rule parser understood are shown.
        </div>
      )}

      <div className="rxp-acts">
        <button
          type="button"
          className="btn-sm on"
          disabled={!ready.length || adding}
          onClick={() => onAdd(ready)}
        >
          {adding ? "Adding…" : `Add ${ready.length} medicine${ready.length === 1 ? "" : "s"}`}
        </button>
        <button type="button" className="btn-sm" onClick={onCancel}>
          Cancel
        </button>
        {keep.length > ready.length && (
          <span className="rxp-note">
            {keep.length - ready.length} still need a brand — pick one or discard
          </span>
        )}
      </div>
    </div>
  );
}

function ChartMedicines({ list }) {
  if (!list.length) {
    return <p className="cn-empty">This patient has no active medicines.</p>;
  }
  return (
    <div className="rx-seed">
      <div className="cn-head">Medicines on the patient&apos;s chart</div>
      <ul className="fin-list">
        {list.map((m) => (
          <li key={m.id}>
            <strong>{m.medicine_name}</strong>
            {(m.change_type === "paused" || m.change_type === "stopped") && (
              <>
                {" "}
                <span className={`rx-chip ${CHANGE_CHIP[m.change_type].cls}`}>
                  {m.change_type === "paused" ? holdLabel(m) : CHANGE_CHIP.stopped.label}
                </span>
              </>
            )}
            {[
              m.dose,
              m.frequency,
              m.clinical_note,
              m.clinical_note && !timesOfItem(m).length ? null : clockOrTiming(m),
            ]
              .filter(Boolean)
              .map((part) => ` · ${part}`)}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function RxSection({
  visitId,
  readOnly,
  onToast,
  onUnsaved,
  station = "doctor",
  amending = false,
  autoSaveMs = null,
  flushRef,
}) {
  const proposing = station === "mo" && !amending;
  const rowStation = station === "mo" && amending ? "mo" : "doctor";
  const { data, isLoading } = usePrescription(visitId, station);
  const add = useAddItem(visitId, station);
  const update = useUpdateItem(visitId, rowStation);
  const deleteForever = useDeleteItemPermanently(visitId, rowStation);
  const [deleting, setDeleting] = useState(null);
  const [deleteHoldFor, setDeleteHoldFor] = useState("2");
  const [deleteHoldReason, setDeleteHoldReason] = useState("");
  const [holdOnly, setHoldOnly] = useState(false);
  const holdDeleting = () =>
    pause.mutate(
      { itemId: deleting.id, ...holdRequest(deleteHoldFor, deleteHoldReason) },
      {
        onSuccess: () => {
          onToast(`${deleting.medicine_name} put on hold`);
          if (editing === deleting.id) setEditing(null);
          setDeleting(null);
        },
      },
    );
  const openRemoveDialog = (item, mode) => {
    deleteForever.reset();
    pause.reset();
    setDeleteHoldFor("2");
    setDeleteHoldReason("");
    setHoldOnly(mode === "hold");
    setDeleting(item);
  };
  const decide = useDecideItem(visitId);
  const [rejecting, setRejecting] = useState(null);
  const [rejectNote, setRejectNote] = useState("");
  const rejectMedicine = () =>
    decide.mutate(
      { itemId: rejecting.id, status: "rejected", note: rejectNote.trim() },
      { onSuccess: () => setRejecting(null) },
    );
  const [pasting, setPasting] = useState(false);
  const [pasteResult, setPasteResult] = useState(null);
  const [pasteError, setPasteError] = useState(null);
  const [pasteAdding, setPasteAdding] = useState(false);
  const parsePaste = useParsePaste(visitId);
  const pause = usePauseItem(visitId, rowStation);
  const resume = useResumeItem(visitId, rowStation);
  const stop = useStopItem(visitId, rowStation);
  const move = useMoveItem(visitId, rowStation);
  const [droppedOrder, setDroppedOrder] = useState(null);
  useEffect(() => setDroppedOrder(null), [data]);
  const resetOrder = useResetRxOrder(visitId, rowStation);
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);
  const [spoken, setSpoken] = useState("");

  const fail = (e) => onToast(e?.response?.data?.error || "That change was not saved");

  // An open editor holds a dose nothing has been told about yet. The page asks
  // before leaving with one, and clears the flag when this section goes.
  const [editorDirty, setEditorDirty] = useState(false);
  useEffect(() => {
    onUnsaved?.("rx", editorDirty);
    onUnsaved?.("add", adding);
  }, [editorDirty, adding, onUnsaved]);
  useEffect(
    () => () => {
      onUnsaved?.("rx", false);
      onUnsaved?.("add", false);
    },
    [onUnsaved],
  );

  const serverItems = data?.items || [];
  const items =
    droppedOrder?.length === serverItems.length
      ? droppedOrder.map((id) => serverItems.find((it) => it.id === id)).filter(Boolean)
      : serverItems;
  const canReorder = !readOnly && items.length > 1;
  const dropMedicine = (itemId, toItemId, from, to) => {
    const ids = items.map((it) => it.id);
    ids.splice(to, 0, ...ids.splice(from, 1));
    setDroppedOrder(ids);
    move.mutate(
      { itemId, toItemId },
      {
        onError: (e) => {
          setDroppedOrder(null);
          fail(e);
        },
      },
    );
  };
  const sortable = useSortableRows(
    items.map((it) => it.id),
    dropMedicine,
    canReorder && !move.isPending,
  );

  if (isLoading)
    return (
      <section className="csec">
        <LoadingRows label="Loading the prescription…" type="table" rows={5} />
      </section>
    );

  return (
    <section className="csec" id="s-rx">
      <div className="cs-head">
        <SectionTitle icon={Pill}>Prescription</SectionTitle>
        <span className="cs-sub">
          {items.length} medicine{items.length === 1 ? "" : "s"} · nothing is dispensed until you
          finalize
        </span>
        <div className="cs-head-r">
          {data?.lastUpdated && (
            <span className="badge b-ink">Last updated: {data.lastUpdated}</span>
          )}
          {data?.orderManual && <span className="badge b-ink">Custom order</span>}
          {!readOnly && items.length > 1 && (
            <button
              type="button"
              className="btn-sm"
              disabled={resetOrder.isPending}
              title="Put the medicines back in the order set in Settings → Medicine order"
              onClick={() =>
                resetOrder.mutate(undefined, {
                  onSuccess: () => onToast("Medicines put back in the standard order"),
                  onError: fail,
                })
              }
            >
              {resetOrder.isPending ? "Sorting…" : "↺ Standard order"}
            </button>
          )}
          {(data?.stopped || []).length > 0 && (
            <button
              type="button"
              className="btn-sm"
              onClick={() =>
                onToast(
                  `Stopped: ${data.stopped
                    .map(
                      (m) =>
                        `${m.medicine_name}${m.stopped_on ? ` (${formatDate(m.stopped_on)})` : ""}`,
                    )
                    .join(" · ")}`,
                )
              }
            >
              Stopped meds
            </button>
          )}
          {!readOnly && (
            <button
              type="button"
              className="voice-pill vp-sm"
              title="Paste a prescription and have the draft fill itself"
              onClick={() => {
                setPasting(true);
                setPasteResult(null);
                setPasteError(null);
              }}
            >
              <Ico as={ClipboardPaste} size={13} /> Paste
            </button>
          )}
          {!readOnly && (
            <VoiceButton
              small
              label="Voice edit"
              title={`Say: ${RX_VOICE_EXAMPLES.join(" · ")}`}
              onText={(text) => {
                setAdding(true);
                setSpoken(text);
              }}
            />
          )}
        </div>
      </div>

      {/* The teaching bar. Dictation fills the add-medicine search; it does not
          execute the phrase (§4b.3). */}
      {!readOnly && (
        <VoiceBar
          examples={RX_VOICE_EXAMPLES}
          onText={(text) => {
            setAdding(true);
            setSpoken(text);
          }}
        />
      )}

      {!readOnly && pasting && (
        <PastePanel
          visitId={visitId}
          reading={parsePaste.isPending}
          error={pasteError}
          result={pasteResult}
          adding={pasteAdding}
          onRead={(text) => {
            setPasteError(null);
            parsePaste.mutate(text, {
              onSuccess: (r) => {
                if (!r.items.length) {
                  setPasteError(
                    r.unreadable.length
                      ? "Nothing here reads as a medicine — add them by hand."
                      : "Nothing to read in that.",
                  );
                  return;
                }
                setPasteResult(r);
              },
              onError: (e) =>
                setPasteError(e?.response?.data?.error || "Could not read that — try again"),
            });
          }}
          onCancel={() => {
            setPasting(false);
            setPasteResult(null);
            setPasteError(null);
          }}
          onAdd={async (rows) => {
            // One request per row, because there is no batch endpoint and
            // addItem's duplicate guard is per row. A 409 is not a failure of
            // the paste — it means the medicine is already in the prescription —
            // so the others still go in and the toast says exactly what happened.
            setPasteAdding(true);
            let added = 0;
            const clashed = [];
            const failed = [];
            for (const r of rows) {
              try {
                await add.mutateAsync({
                  medicineName: r.medicineName,
                  dose: r.dose || null,
                  frequency: r.frequency || null,
                  timing: r.timing || null,
                  timingCategory: r.timingCategory || null,
                  duration: r.duration || null,
                  reason: r.reason || null,
                  composition: r.composition || null,
                  drugClass: r.drugClass || null,
                  changeType: "new",
                });
                added += 1;
              } catch (e) {
                if (e?.response?.status === 409) clashed.push(r.medicineName);
                else failed.push(r.medicineName);
              }
            }
            setPasteAdding(false);
            setPasting(false);
            setPasteResult(null);
            onToast(
              [
                `${added} added`,
                clashed.length
                  ? `${clashed.length} already in the prescription (${clashed.join(", ")})`
                  : "",
                failed.length ? `${failed.length} could not be added (${failed.join(", ")})` : "",
              ]
                .filter(Boolean)
                .join(" · "),
            );
          }}
        />
      )}

      <InteractionPanel visitId={visitId} readOnly={readOnly} onToast={onToast} station={station} />

      {items.length === 0 && !readOnly && (
        <div className="rx-seed">
          <p className="cn-empty">
            {data?.activeMedications?.length
              ? "This prescription is empty, but the patient's chart has active medicines. Add the ones to continue below."
              : "This patient has no active medicines. Add the first one below."}
          </p>
        </div>
      )}
      {items.length === 0 && readOnly && <ChartMedicines list={data?.activeMedications || []} />}

      {items.length > 0 && (
        <div className="rx-thead">
          <span className="rx-num">#</span>
          <span className="rx-main">Medicine</span>
          <span className="rx-col-dose">Dose</span>
          <span className="rx-col-timing">Timing</span>
          <span className="rx-col-for">For</span>
          <span className="rx-col-acts">Actions</span>
        </div>
      )}

      {items.map((item, i) => {
        const chip = CHANGE_CHIP[item.change_type];
        const sortState = sortable.rowState(i);
        return (
          <div
            className={`rx-item${sortable.sorting ? " rx-sorting" : ""}${
              sortState.pressed ? " rx-pressed" : ""
            }${sortState.lifted ? " rx-lifted" : ""}`}
            key={item.id}
            ref={sortable.rowRef(item.id)}
            style={sortState.style}
          >
            <div
              className={`rx-row${item.change_type === "stopped" ? " rx-gone" : ""}${
                item.change_type === "new" ? " rx-isnew" : ""
              }${item.change_type === "changed" ? " rx-ischanged" : ""}${
                item.approval_status === "pending" ? " rx-proposed" : ""
              }${canReorder && !move.isPending ? " rx-draggable" : ""}`}
              title={canReorder ? "Drag to reorder" : undefined}
              onPointerDown={sortable.onPointerDown(item.id)}
            >
              <div className="rx-num">
                {i + 1}.
                {canReorder && (
                  <span className={`rx-grip${move.isPending ? " is-busy" : ""}`} aria-hidden="true">
                    <Ico as={GripVertical} size={14} />
                  </span>
                )}
                {canReorder && (
                  <div className="rx-move">
                    <button
                      type="button"
                      aria-label={`Move ${item.medicine_name} up`}
                      title="Move up"
                      disabled={i === 0 || move.isPending}
                      onClick={() =>
                        move.mutate({ itemId: item.id, direction: "up" }, { onError: fail })
                      }
                    >
                      <Ico as={ChevronUp} size={12} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${item.medicine_name} down`}
                      title="Move down"
                      disabled={i === items.length - 1 || move.isPending}
                      onClick={() =>
                        move.mutate({ itemId: item.id, direction: "down" }, { onError: fail })
                      }
                    >
                      <Ico as={ChevronDown} size={12} />
                    </button>
                  </div>
                )}
              </div>
              <div className="rx-main">
                <div className="rx-name">
                  {item.form && (
                    <span className="rx-type">
                      {medicineTypeFor({ form: item.form }) || item.form}
                    </span>
                  )}{" "}
                  {item.medicine_name}
                  {chip && (
                    <span className={`rx-chip ${chip.cls}`}>
                      <Ico as={chip.icon} size={11} />{" "}
                      {item.change_type === "paused" ? holdLabel(item) : chip.label}
                    </span>
                  )}
                  {item.typed_by_doctor && (
                    <span
                      className="rx-chip ch-adjusted"
                      title="Not in our medicine list — the pharmacy has been told it is needed"
                    >
                      Typed by doctor
                    </span>
                  )}
                  {item.approval_status === "pending" && (
                    <span className="rx-chip ch-proposed">
                      <Ico as={Stethoscope} size={11} /> Proposed by{" "}
                      {item.proposed_by_name || "the Chief Endocrinologist"}
                    </span>
                  )}
                  {item.approval_status === "approved" && (
                    <span className="rx-chip ch-approved">
                      <Ico as={Check} size={11} /> Approved
                    </span>
                  )}
                  {item.approval_status === "adjusted" && (
                    <span className="rx-chip ch-adjusted">
                      <Ico as={Pencil} size={11} /> Adjusted
                    </span>
                  )}
                </div>
                {/* composition · why — the column a consultant scans. */}
                <div className="rx-sub">{item.composition || "—"}</div>
                {(item.previous_dose || item.stop_reason) && (
                  <div className="rx-meta">
                    {item.previous_dose ? `was ${item.previous_dose}` : ""}
                    {item.previous_dose && item.stop_reason ? " · " : ""}
                    {item.stop_reason || ""}
                  </div>
                )}
              </div>
              {/* Dose and timing are columns now, as the prototype has them: a
                consultant compares them down the list, not across a sentence. */}
              <div className="rx-col-dose">
                {[item.dose, item.frequency].filter(Boolean).join(" ") || "—"}
              </div>
              <div className="rx-col-timing">
                {timingsOf(item)
                  .map((k) => TIMING_LABEL[k] || k)
                  .join(" · ") || "not set"}
                {timesOfItem(item).length > 0 && (
                  <em>{timesOfItem(item).map(timeText).join(" · ")}</em>
                )}
              </div>
              <div className="rx-col-for">
                {item.reason ? <span className="rx-for">{item.reason}</span> : "—"}
              </div>
              {!readOnly && (
                <div className="rx-rowacts">
                  {item.approval_status === "pending" && !proposing && (
                    <button
                      type="button"
                      className="ra-btn ra-approve"
                      onClick={() =>
                        decide.mutate({ itemId: item.id, status: "approved" }, { onError: fail })
                      }
                    >
                      <Ico as={Check} size={13} /> Approve
                    </button>
                  )}
                  <button
                    type="button"
                    className="ra-btn ra-edit"
                    onClick={() => setEditing(editing === item.id ? null : item.id)}
                  >
                    {editing === item.id
                      ? "Close"
                      : item.approval_status === "pending"
                        ? "Adjust"
                        : "Edit"}
                  </button>
                  {/* A medicine the consultant added by mistake is removed; one the
                    patient is actually taking is stopped, with a reason. */}
                  {item.approval_status === "pending" && !proposing ? (
                    <button
                      type="button"
                      className="ra-btn ra-stop"
                      onClick={() => {
                        decide.reset();
                        setRejectNote("");
                        setRejecting(item);
                      }}
                    >
                      Reject
                    </button>
                  ) : item.change_type === "new" ? null : (
                    <>
                      {(item.change_type === "paused" || item.change_type === "stopped") && (
                        <button
                          type="button"
                          className="ra-btn ra-resume"
                          onClick={() => resume.mutate(item.id, { onError: fail })}
                        >
                          Resume
                        </button>
                      )}
                      {item.change_type !== "paused" && item.change_type !== "stopped" && (
                        <button
                          type="button"
                          className="ra-btn ra-pause"
                          aria-label={`Hold ${item.medicine_name}`}
                          title="Hold — choose how long"
                          onClick={() => openRemoveDialog(item, "hold")}
                        >
                          Hold
                        </button>
                      )}
                      {item.change_type !== "stopped" && (
                        <button
                          type="button"
                          className="ra-btn ra-stop"
                          onClick={() => setEditing(item.id)}
                          title="Stopping needs a reason — opens the row"
                        >
                          Stop
                        </button>
                      )}
                    </>
                  )}
                  {!(item.approval_status === "pending" && !proposing) && (
                    <button
                      type="button"
                      className="ra-btn ra-stop"
                      aria-label={`Delete ${item.medicine_name} permanently`}
                      title="Delete permanently or hold — asks first"
                      onClick={() => openRemoveDialog(item, "delete")}
                    >
                      Delete
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Full width, beneath the row — a six-field form does not belong in
                one seventh of a table row. */}
            {editing === item.id && !readOnly && (
              <RowEditor
                item={item}
                onSave={(patch) => {
                  update.mutate({ itemId: item.id, ...patch }, { onError: fail });
                  setEditing(null);
                }}
                onAutoSave={(patch) =>
                  update.mutateAsync({ itemId: item.id, ...patch }).catch((e) => {
                    fail(e);
                    throw e;
                  })
                }
                autoSaveMs={autoSaveMs}
                onDirty={setEditorDirty}
                flushRef={flushRef}
                onCancel={() => setEditing(null)}
                onPause={(hold) => {
                  pause.mutate({ itemId: item.id, ...hold }, { onError: fail });
                  setEditing(null);
                }}
                onStop={(reason) => {
                  stop.mutate({ itemId: item.id, reason }, { onError: fail });
                  setEditing(null);
                }}
              />
            )}
          </div>
        );
      })}

      {!readOnly &&
        (adding ? (
          <AddMedicine
            visitId={visitId}
            initialQuery={spoken}
            onAdd={(item) => {
              add.mutate(item, { onError: fail, onSuccess: () => setAdding(false) });
            }}
            onClose={() => {
              setAdding(false);
              setSpoken("");
            }}
          />
        ) : (
          <button type="button" className="btn-sm on rx-addbtn" onClick={() => setAdding(true)}>
            + Add medicine
          </button>
        ))}

      <ConfirmModal
        open={!!rejecting}
        title={rejecting ? `Reject ${rejecting.medicine_name}?` : ""}
        message={
          rejecting && (
            <div className="rx-reject">
              <label htmlFor="rx-reject-note">Why is it not being prescribed?</label>
              <TextArea
                id="rx-reject-note"
                autoFocus
                required
                rows={3}
                value={rejectNote}
                disabled={decide.isPending}
                onChange={(e) => setRejectNote(e.target.value)}
              />
            </div>
          )
        }
        confirmLabel={decide.isPending ? "Rejecting…" : "Reject medicine"}
        confirmDisabled={!rejectNote.trim()}
        busy={decide.isPending}
        error={
          decide.isError
            ? decide.error?.response?.data?.error || "The medicine was not rejected. Try again."
            : null
        }
        onCancel={() => {
          if (!decide.isPending) setRejecting(null);
        }}
        onConfirm={rejectMedicine}
      />

      <ConfirmModal
        open={!!deleting}
        variant={holdOnly ? "primary" : "danger"}
        title={
          deleting
            ? holdOnly
              ? `Hold ${deleting.medicine_name}?`
              : `Delete or hold ${deleting.medicine_name}?`
            : ""
        }
        message={
          deleting && (
            <>
              <strong>
                {deleting.medicine_name}
                {[deleting.dose, deleting.frequency].filter(Boolean).length
                  ? ` · ${[deleting.dose, deleting.frequency].filter(Boolean).join(" ")}`
                  : ""}
              </strong>
              <br />
              {holdOnly ? (
                "Keeps it on the chart, marked on hold, so it can be resumed when needed."
              ) : (
                <>
                  <strong>Delete permanently</strong> —{" "}
                  {deleting.source_medication_id
                    ? "removes it from this prescription and from the patient's medicine chart. It will not appear in their history and this cannot be undone."
                    : "removes it from this prescription. This cannot be undone."}
                  {deleting.pharmacy_history &&
                    " The pharmacy has already given this medicine; that dispensing record is kept in the audit log."}
                  <br />
                  <strong>Hold instead</strong> — keeps it on the chart, marked on hold, so it can
                  be resumed when needed.
                </>
              )}
              <div className="rx-hold-field">
                <span id="rx-hold-for-label">Hold for</span>
                <Dropdown
                  id="rx-hold-for"
                  className="rx-hold-field__dd"
                  value={deleteHoldFor}
                  onChange={setDeleteHoldFor}
                  options={HOLD_DROPDOWN_OPTIONS}
                  disabled={deleteForever.isPending || pause.isPending}
                />
              </div>
              <label className="rx-hold-field" htmlFor="rx-hold-reason">
                <span>Reason</span>
                <input
                  id="rx-hold-reason"
                  type="text"
                  className="rx-hold-field__reason"
                  value={deleteHoldReason}
                  onChange={(e) => setDeleteHoldReason(e.target.value)}
                  placeholder="Optional — shown to the patient in the app"
                  maxLength={300}
                  disabled={deleteForever.isPending || pause.isPending}
                />
              </label>
            </>
          )
        }
        confirmLabel={holdOnly ? "Hold" : "Delete permanently"}
        secondaryLabel="Hold instead"
        busy={deleteForever.isPending || pause.isPending}
        error={
          deleteForever.isError
            ? deleteForever.error?.response?.data?.error ||
              "The medicine was not deleted. Try again."
            : pause.isError
              ? pause.error?.response?.data?.error || "The medicine was not put on hold. Try again."
              : null
        }
        onCancel={() => setDeleting(null)}
        onSecondary={holdOnly ? undefined : () => holdDeleting()}
        onConfirm={() =>
          holdOnly
            ? holdDeleting()
            : deleteForever.mutate(deleting.id, {
                onSuccess: () => {
                  onToast(`${deleting.medicine_name} deleted permanently`);
                  if (editing === deleting.id) setEditing(null);
                  setDeleting(null);
                },
              })
        }
      />
    </section>
  );
}

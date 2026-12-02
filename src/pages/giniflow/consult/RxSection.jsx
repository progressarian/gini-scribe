import { useCallback, useEffect, useRef, useState } from "react";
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
  useAddExternal,
  useRemoveExternal,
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
import { timeText } from "../../../components/ui/TimePicker";
import useDismissOnOutside from "../../../hooks/useDismissOnOutside";
import { extractDose } from "../../../lib/medName";
import { dosesFor, DEFAULT_TIMINGS } from "../../../../shared/giniflowMedTiming.js";
import { MEDICINE_TYPES, medicineTypeFor } from "../../../../shared/medicineTypes.js";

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
function TimingPicker({ value, frequency, onChange, disabled }) {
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
      <div className="rx-timings__chips">
        {TIMINGS.map(([k, l]) => (
          <button
            type="button"
            key={k}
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
  new: { cls: "ch-new", label: "🆕 Added this visit" },
  changed: { cls: "ch-changed", label: "↑ Changed" },
  paused: { cls: "ch-paused", label: "⏸ Paused" },
  stopped: { cls: "ch-stopped", label: "✕ Stopped" },
};

const PAUSE_OPTIONS = [1, 2, 4, 6, 8, 12];

function MedicineTypeSelect({ value, onChange, placeholder, ...props }) {
  return (
    <select {...props} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {MEDICINE_TYPES.map((type) => (
        <option key={type} value={type}>
          {type}
        </option>
      ))}
    </select>
  );
}

function MedicineTypeField({ value, onChange }) {
  return (
    <label>
      Medicine type
      <MedicineTypeSelect className="cp-inp" value={value} onChange={onChange} placeholder="—" />
    </label>
  );
}

function RowEditor({ item, onSave, onCancel, onPause, onStop }) {
  const [form, setForm] = useState({
    dose: item.dose || "",
    frequency: item.frequency || "",
    timingCategories: timingsOf(item),
    timesOfDay: timesOfItem(item),
    duration: item.duration || "",
    reason: item.reason || "",
    patientInstruction: item.patient_instruction || "",
    route: item.route || "Oral",
    form: medicineTypeFor({ form: item.form, name: item.medicine_name }),
  });
  const [stopping, setStopping] = useState(false);
  const [pauseWeeks, setPauseWeeks] = useState(2);
  const [stopReason, setStopReason] = useState("");
  const set = (f) => (e) => setForm((p) => ({ ...p, [f]: e.target.value }));

  return (
    <div className="rx-edit">
      <div className="rx-grid">
        <MedicineTypeField
          value={form.form}
          onChange={(type) => setForm((p) => ({ ...p, form: type }))}
        />
        <label>
          Dose
          <input className="cp-inp" value={form.dose} onChange={set("dose")} />
        </label>
        <label>
          Frequency
          <select
            className="cp-inp"
            value={form.frequency}
            onChange={(e) =>
              setForm((p) => ({
                ...withDefaultTimings(p, e.target.value),
                timesOfDay: fitTimes(p.timesOfDay, e.target.value),
              }))
            }
          >
            <option value="">—</option>
            {FREQUENCIES.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        <label>
          Route
          <select className="cp-inp" value={form.route} onChange={set("route")}>
            {["Oral", "SC", "IM", "IV", "Topical", "Inhaled"].map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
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
          <button
            type="button"
            className="btn-sm on"
            onClick={() =>
              onSave({
                ...form,
                timingCategories: form.timingCategories,
                timesOfDay: cleanTimes(form.timesOfDay),
              })
            }
          >
            Save
          </button>
          <button type="button" className="btn-sm" onClick={onCancel}>
            Cancel
          </button>
          {/* Pause and stop are different clinical acts: a pause keeps the
              medicine and a resume date, a stop ends it. */}
          <div className="ep-pause-wrap" role="group" aria-label="Pause this medicine">
            <select
              className="ep-pause-weeks"
              value={pauseWeeks}
              onChange={(e) => setPauseWeeks(Number(e.target.value))}
              aria-label="How long to pause for"
            >
              {PAUSE_OPTIONS.map((w) => (
                <option key={w} value={w}>
                  {w === 1 ? "1 week" : `${w} weeks`}
                </option>
              ))}
            </select>
            <button type="button" className="btn-sm ep-pause" onClick={() => onPause(pauseWeeks)}>
              Pause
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
        <MedicineTypeSelect
          className="cp-inp rx-type-select"
          aria-label="Medicine type"
          placeholder="Type"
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
            className="cp-inp"
            autoFocus
            autoComplete="off"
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
                        {r.stock.out ? "✗ out" : `✓ ${r.stock.qty}`}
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
                className="cp-inp"
                autoFocus={!!picked}
                value={form.dose}
                onChange={(e) => setForm((p) => ({ ...p, dose: e.target.value }))}
              />
            </label>
            <label>
              Frequency
              <select
                className="cp-inp"
                value={form.frequency}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    frequency: e.target.value,
                    timingCategories: DEFAULT_TIMINGS[e.target.value] || [],
                    timesOfDay: fitTimes(p.timesOfDay, e.target.value),
                  }))
                }
              >
                {FREQUENCIES.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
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
          <RemarksField
            value={form.reason}
            onChange={(reason) => setForm((p) => ({ ...p, reason }))}
          />
          <div className="rx-acts">
            <button
              type="button"
              className="btn-sm on"
              disabled={!picked}
              title={picked ? undefined : "Pick the medicine from the list first"}
              onClick={() =>
                onAdd({
                  medicineName: picked.name,
                  composition: picked.composition,
                  drugClass: picked.drugClass,
                  changeType: "new",
                  ...form,
                  timingCategories: form.timingCategories,
                  timesOfDay: cleanTimes(form.timesOfDay),
                })
              }
            >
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

// A medicine another hospital prescribed. The prescriber is required, because
// an external medicine with nobody's name against it cannot be chased and the
// interaction check has nobody to cite.
//
// Gini never dispenses these: the seed filters them out, the card marks them
// Ext, and the pharmacy screen does not list them. They are here so the
// combined list exists at all.
function ExternalMedicineForm({ onAdd, onClose }) {
  const [f, setF] = useState({
    medicineName: "",
    dose: "",
    frequency: "",
    timingCategories: [],
    timesOfDay: [],
    prescriberName: "",
    prescriberHospital: "",
    form: "",
    instructions: "",
  });
  const set = (k) => (e) => setF((prev) => ({ ...prev, [k]: e.target.value }));
  const ready = f.medicineName.trim() && f.prescriberName.trim();

  return (
    <div className="rx-add">
      <div className="cn-head">Type a medicine</div>
      <div className="rx-search-row">
        <MedicineTypeSelect
          className="cp-inp rx-type-select"
          aria-label="Medicine type"
          placeholder="Type"
          value={f.form}
          onChange={(type) => setF((prev) => ({ ...prev, form: type, formPicked: true }))}
        />
        <input
          className="cp-inp"
          autoFocus
          aria-label="Medicine"
          placeholder="Medicine name"
          value={f.medicineName}
          onChange={(e) => {
            const medicineName = e.target.value;
            setF((prev) => ({
              ...prev,
              medicineName,
              form: prev.formPicked ? prev.form : medicineTypeFor({ name: medicineName }),
            }));
          }}
        />
      </div>
      <div className="rx-grid">
        <label>
          Dose
          <input className="cp-inp" value={f.dose} onChange={set("dose")} />
        </label>
        <label>
          Frequency
          <select
            className="cp-inp"
            value={f.frequency}
            onChange={(e) =>
              setF((prev) => ({
                ...withDefaultTimings(prev, e.target.value),
                timesOfDay: fitTimes(prev.timesOfDay, e.target.value),
              }))
            }
          >
            <option value="">—</option>
            {FREQUENCIES.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label>
          Prescribed by
          <input className="cp-inp" value={f.prescriberName} onChange={set("prescriberName")} />
        </label>
        <label>
          Hospital
          <input
            className="cp-inp"
            value={f.prescriberHospital}
            onChange={set("prescriberHospital")}
          />
        </label>
      </div>
      <TimingPicker
        value={f.timingCategories}
        frequency={f.frequency}
        onChange={(timingCategories) => setF((prev) => ({ ...prev, timingCategories }))}
      />
      <DoseTimesField
        value={f.timesOfDay}
        frequency={f.frequency}
        timingCategories={f.timingCategories}
        onChange={(timesOfDay) => setF((prev) => ({ ...prev, timesOfDay }))}
      />
      <RemarksField
        value={f.instructions}
        onChange={(instructions) => setF((prev) => ({ ...prev, instructions }))}
      />
      <div className="rx-acts">
        <button
          type="button"
          className="btn-sm on"
          disabled={!ready}
          title={ready ? undefined : "The medicine and who prescribed it are both needed"}
          onClick={() => {
            const { formPicked, ...med } = f;
            onAdd({ ...med, form: med.form || null, timesOfDay: cleanTimes(med.timesOfDay) });
          }}
        >
          Add
        </button>
        <button type="button" className="btn-sm" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// Paste a prescription and have the draft fill itself.
// docs/gini-flow/27-RX-PASTE-PLAN.md §5.
//
// Two states in one inline panel: the textarea, then the review table. Inline
// because that is this section's idiom — the teaching bar, the add form and the
// external-medicine form all open in place, and a modal here would be the only
// one on the screen.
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
        <div className="rxp-head">📋 Paste a prescription</div>
        <textarea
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
          <div className="rxp-ok">{r.matched ? "✓" : "⚠"}</div>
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
              {editing === r.key ? "Close" : "✎"}
            </button>
            <button
              type="button"
              className="ra-btn ra-stop"
              title="Discard this line"
              onClick={() => patch(r.key, { discarded: true })}
            >
              ✕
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
}) {
  const proposing = station === "mo" && !amending;
  const rowStation = station === "mo" && amending ? "mo" : "doctor";
  const { data, isLoading } = usePrescription(visitId, station);
  const add = useAddItem(visitId, station);
  const update = useUpdateItem(visitId, rowStation);
  const deleteForever = useDeleteItemPermanently(visitId, rowStation);
  const [deleting, setDeleting] = useState(null);
  const decide = useDecideItem(visitId);
  const addExternal = useAddExternal(visitId);
  const removeExternal = useRemoveExternal(visitId);
  const [addingExternal, setAddingExternal] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [pasteResult, setPasteResult] = useState(null);
  const [pasteError, setPasteError] = useState(null);
  const [pasteAdding, setPasteAdding] = useState(false);
  const parsePaste = useParsePaste(visitId);
  const pause = usePauseItem(visitId, rowStation);
  const resume = useResumeItem(visitId, rowStation);
  const stop = useStopItem(visitId, rowStation);
  const move = useMoveItem(visitId, rowStation);
  const resetOrder = useResetRxOrder(visitId, rowStation);
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);
  const [spoken, setSpoken] = useState("");

  const fail = (e) => onToast(e?.response?.data?.error || "That change was not saved");

  // An open editor holds a dose nothing has been told about yet. The page asks
  // before leaving with one, and clears the flag when this section goes.
  const editorOpen = !!editing;
  const formOpen = adding || addingExternal;
  useEffect(() => {
    onUnsaved?.("rx", editorOpen);
    onUnsaved?.("add", formOpen);
  }, [editorOpen, formOpen, onUnsaved]);
  useEffect(
    () => () => {
      onUnsaved?.("rx", false);
      onUnsaved?.("add", false);
    },
    [onUnsaved],
  );

  if (isLoading) return <section className="csec">Loading the prescription…</section>;
  const items = data?.items || [];

  return (
    <section className="csec" id="s-rx">
      <div className="cs-head">
        <h2>💊 Prescription</h2>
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
                    .map((m) => `${m.medicine_name}${m.stopped_on ? ` (${m.stopped_on})` : ""}`)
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
              📋 Paste
            </button>
          )}
          {!readOnly && (
            <VoiceButton
              small
              label="🎤 Voice edit"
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
                `✓ ${added} added`,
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
              ? "The draft is empty, but this patient is on medicines — reopen the patient to seed it, or add them below."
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
        return (
          <div className="rx-item" key={item.id}>
            <div
              className={`rx-row${item.change_type === "stopped" ? " rx-gone" : ""}${
                item.change_type === "new" ? " rx-isnew" : ""
              }${item.change_type === "changed" ? " rx-ischanged" : ""}${
                item.approval_status === "pending" ? " rx-proposed" : ""
              }`}
            >
              <div className="rx-num">
                {i + 1}.
                {!readOnly && items.length > 1 && (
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
                      ▲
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
                      ▼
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
                  {chip && <span className={`rx-chip ${chip.cls}`}>{chip.label}</span>}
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
                      🩺 Proposed by {item.proposed_by_name || "the Chief Endocrinologist"}
                    </span>
                  )}
                  {item.approval_status === "approved" && (
                    <span className="rx-chip ch-approved">✓ Approved</span>
                  )}
                  {item.approval_status === "adjusted" && (
                    <span className="rx-chip ch-adjusted">✎ Adjusted</span>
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
                      ✓ Approve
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
                        const note = window.prompt(
                          `Why is ${item.medicine_name} not being prescribed?`,
                        );
                        if (note?.trim())
                          decide.mutate(
                            { itemId: item.id, status: "rejected", note: note.trim() },
                            { onError: fail },
                          );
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
                          onClick={() =>
                            pause.mutate({ itemId: item.id, weeks: 2 }, { onError: fail })
                          }
                        >
                          Pause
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
                      title="Delete permanently — asks before deleting"
                      onClick={() => {
                        deleteForever.reset();
                        setDeleting(item);
                      }}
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
                onCancel={() => setEditing(null)}
                onPause={(weeks) => {
                  pause.mutate({ itemId: item.id, weeks }, { onError: fail });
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

      {/* Other doctors' prescriptions: shown, never dispensed. */}
      <div className="cs-head">
        <h3>🏥 Medicines typed by doctor</h3>
        <span className="cs-sub">
          from other doctors · shown on the card, not dispensed by Gini
        </span>
      </div>
      {(data?.external || []).length === 0 && (
        <div className="cn-empty">None recorded for this patient.</div>
      )}
      {!readOnly &&
        (addingExternal ? (
          <ExternalMedicineForm
            onAdd={(med) =>
              addExternal.mutate(med, {
                onError: fail,
                onSuccess: () => setAddingExternal(false),
              })
            }
            onClose={() => setAddingExternal(false)}
          />
        ) : (
          <button
            type="button"
            className="btn-sm rx-addbtn"
            onClick={() => setAddingExternal(true)}
          >
            + Type a medicine
          </button>
        ))}
      {(data?.external || []).map((m) => (
        <div className="rx-ext" key={m.id}>
          <div className="rx-main">
            <div className="rx-name">{m.name}</div>
            <div className="rx-meta">
              {[m.dose, m.frequency, clockOrTiming(m)].filter(Boolean).join(" · ") || "—"} ·{" "}
              {m.external_doctor}
              {m.since_date ? ` · since ${m.since_date}` : ""}
            </div>
            {m.instructions && <div className="rx-sub">{m.instructions}</div>}
          </div>
          {/* An unchecked interaction must look unchecked. Rendering "no
              interaction" for a pair nobody has checked would be the most
              dangerous thing on this screen. */}
          <span className={`rx-inter${m.clinical_note ? " flagged" : ""}`}>
            {m.clinical_note ? `⚠ ${m.clinical_note}` : "interaction not checked"}
          </span>
          {!readOnly && (
            <button
              type="button"
              className="ra-btn ra-stop"
              disabled={removeExternal.isPending}
              aria-label={`Remove ${m.name}`}
              onClick={() => {
                if (!window.confirm(`Remove ${m.name} from this patient's typed medicines?`))
                  return;
                removeExternal.mutate(m.id, {
                  onError: fail,
                  onSuccess: () => onToast(`${m.name} removed`),
                });
              }}
            >
              Remove
            </button>
          )}
        </div>
      ))}

      <ConfirmModal
        open={!!deleting}
        title={deleting ? `Delete ${deleting.medicine_name} permanently?` : ""}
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
              {deleting.source_medication_id
                ? "This removes the medicine from this prescription and from the patient's medicine chart. It will not appear in their history and this cannot be undone. If the patient was taking it, use Stop instead so a record is kept."
                : "This removes the medicine from this prescription. This cannot be undone."}
            </>
          )
        }
        confirmLabel="Delete permanently"
        busy={deleteForever.isPending}
        error={
          deleteForever.isError
            ? deleteForever.error?.response?.data?.error ||
              "The medicine was not deleted. Try again."
            : null
        }
        onCancel={() => setDeleting(null)}
        onConfirm={() =>
          deleteForever.mutate(deleting.id, {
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

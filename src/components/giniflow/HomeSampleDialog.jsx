import { useEffect, useId, useRef, useState } from "react";
import { House } from "lucide-react";
import {
  HOME_AMOUNT_MAX,
  HOME_COLLECTORS,
  HOME_NOTE_MAX,
  HOME_PAY_MODES,
  homeRecordText,
  homeSampleProblems,
} from "../../../shared/homeCollectors.js";
import { istClock } from "../../../shared/homeCollection.js";
import { requestErrorOf } from "../billing/format";
import ConfirmModal from "../ui/ConfirmModal";
import OptionCards from "../ui/OptionCards";
import Dropdown from "../ui/Dropdown";
import TimePicker from "../ui/TimePicker";
import InfoTip from "../ui/InfoTip";
import { useHomeSampleHistory, useSaveHomeSample } from "../../queries/hooks/useHomeSample";
import "../../styles/flow.css";
import "../../pages/billing/billing.css";
import "../../pages/billing/billingUi.css";
import "./cancelRequests.css";
import "./homeSample.css";

export const emptyHomeAnswer = {
  sample: "",
  collectedTime: "",
  collectedBy: "",
  payment: "",
  amount: "",
  mode: "",
  note: "",
};

export const answerFromRecord = (record) =>
  record
    ? {
        sample: record.sample,
        collectedTime: istClock(record.collectedAt),
        collectedBy: record.collectedBy || "",
        payment: record.payment || "",
        amount: record.amount ? String(record.amount) : "",
        mode: record.mode || "",
        note: record.note || "",
      }
    : emptyHomeAnswer;

export const homeProblemsNow = (answer, { brief = false } = {}) =>
  homeSampleProblems(answer, istClock(new Date()), { brief });

const fullHomePayload = (answer) => ({
  sample: answer.sample,
  collectedTime: answer.sample === "collected" ? answer.collectedTime || null : null,
  collectedBy: answer.sample === "collected" ? answer.collectedBy : null,
  payment: answer.sample === "collected" ? answer.payment : null,
  amount: answer.sample === "collected" && answer.payment === "paid" ? answer.amount : null,
  mode: answer.sample === "collected" && answer.payment === "paid" ? answer.mode : null,
  note: answer.note.trim() || null,
});

export const homePayload = (answer, { brief = false } = {}) =>
  brief
    ? { brief: true, sample: answer.sample, note: answer.note.trim() || null }
    : fullHomePayload(answer);

const SAMPLE_OPTIONS = [
  { value: "collected", label: "Collected at home" },
  { value: "not_collected", label: "Not collected" },
];

const DEFAULT_MODE = HOME_PAY_MODES[0].value;

const COLLECTOR_OPTIONS = HOME_COLLECTORS.map((name) => ({ value: name, label: name }));

const PAYMENT_OPTIONS = [
  { value: "paid", label: "Paid at home" },
  { value: "pending", label: "Pending" },
];

function FieldError({ id, text }) {
  return text ? (
    <p id={id} className="bill-dialog__error">
      {text}
    </p>
  ) : null;
}

export function HomeSampleFields({
  value,
  onChange,
  problems,
  showErrors,
  withNote = true,
  sampleOnly = false,
}) {
  const uid = useId();
  const set = (patch) => onChange({ ...value, ...patch });
  const err = (key) => (showErrors ? problems[key] : "");
  const ids = (key) => ({ id: `${uid}-${key}`, err: `${uid}-${key}-err` });
  const described = (key) => (err(key) ? ids(key).err : undefined);
  const collected = value.sample === "collected";
  const details = collected && !sampleOnly;
  const paid = details && value.payment === "paid";

  return (
    <>
      <div className="hs-set">
        <OptionCards
          legend="Sample"
          compact
          options={SAMPLE_OPTIONS}
          value={value.sample}
          onSelect={(sample) => set({ sample })}
        />
        <FieldError id={ids("sample").err} text={err("sample")} />
        {details && (
          <div className="hs-row">
            <div className="fset__field">
              <span className="hs-label">Time (optional)</span>
              <TimePicker
                value={value.collectedTime}
                onChange={(collectedTime) => set({ collectedTime })}
                ariaLabel="Time (optional)"
                placeholder="Choose time"
                tone="brand"
              />
              <FieldError id={ids("collectedTime").err} text={err("collectedTime")} />
            </div>
            <div className="fset__field">
              <label htmlFor={ids("collectedBy").id} id={`${ids("collectedBy").id}-label`}>
                Collected by (required)
              </label>
              <Dropdown
                id={ids("collectedBy").id}
                value={value.collectedBy}
                options={COLLECTOR_OPTIONS}
                placeholder="Choose…"
                onChange={(collectedBy) => set({ collectedBy })}
                aria-invalid={err("collectedBy") ? true : undefined}
                aria-describedby={described("collectedBy")}
              />
              <FieldError id={ids("collectedBy").err} text={err("collectedBy")} />
            </div>
          </div>
        )}
      </div>

      {details && (
        <div className="hs-set">
          <OptionCards
            legend={
              <span className="hs-legend">
                Payment
                <InfoTip label="payment">
                  A record of what the collector reported. It is not a payment on the bill — take
                  the money on the bill when it reaches the desk.
                </InfoTip>
              </span>
            }
            compact
            options={PAYMENT_OPTIONS}
            value={value.payment}
            onSelect={(payment) => set({ payment })}
          />
          <FieldError id={ids("payment").err} text={err("payment")} />
          {paid && (
            <div className="hs-row">
              <div className="fset__field">
                <label htmlFor={ids("amount").id}>Amount in ₹ (required)</label>
                <div className="cxl-value">
                  <span aria-hidden="true">₹</span>
                  <input
                    id={ids("amount").id}
                    className="jb-assign"
                    inputMode="numeric"
                    maxLength={String(HOME_AMOUNT_MAX).length}
                    value={value.amount}
                    onChange={(e) => set({ amount: e.target.value.replace(/\D/g, "") })}
                    aria-invalid={Boolean(err("amount"))}
                    aria-describedby={described("amount")}
                  />
                </div>
                <FieldError id={ids("amount").err} text={err("amount")} />
              </div>
              <div className="fset__field">
                <label htmlFor={ids("mode").id} id={`${ids("mode").id}-label`}>
                  Mode (required)
                </label>
                <Dropdown
                  id={ids("mode").id}
                  value={value.mode}
                  options={HOME_PAY_MODES}
                  placeholder="Choose…"
                  onChange={(mode) => set({ mode })}
                  aria-invalid={err("mode") ? true : undefined}
                  aria-describedby={described("mode")}
                />
                <FieldError id={ids("mode").err} text={err("mode")} />
              </div>
            </div>
          )}
        </div>
      )}

      {withNote && (
        <div className="fset__field">
          <label htmlFor={ids("note").id}>Note (optional)</label>
          <input
            id={ids("note").id}
            className="jb-assign"
            maxLength={HOME_NOTE_MAX}
            value={value.note}
            onChange={(e) => set({ note: e.target.value })}
          />
        </div>
      )}
    </>
  );
}

export function HomeSampleLine({ record }) {
  const text = homeRecordText(record, istClock);
  return (
    <div className="ar-home" aria-label="Home collection">
      <span className="badge b-home">🏠 Home collection</span>
      <span>Sample: {text.sample}</span>
      {text.payment &&
        (text.pending ? (
          <span className="badge b-amb">{text.payment}</span>
        ) : (
          <span>Payment: {text.payment}</span>
        ))}
    </div>
  );
}

const historyLine = (r) => {
  const text = homeRecordText(r, istClock);
  return [text.sample, text.payment, r.note].filter(Boolean).join(" · ");
};

export default function HomeSampleDialog({ arrival, onClose, onSaved }) {
  const save = useSaveHomeSample();
  const [answer, setAnswer] = useState(() => {
    const saved = arrival.homeRecord ? answerFromRecord(arrival.homeRecord) : null;
    return saved
      ? { ...saved, mode: saved.mode || DEFAULT_MODE }
      : {
          ...emptyHomeAnswer,
          sample: "collected",
          collectedBy: HOME_COLLECTORS[0],
          mode: DEFAULT_MODE,
        };
  });
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const { data: history = [] } = useHomeSampleHistory(arrival.visitId);
  const body = useRef(null);
  const problems = homeProblemsNow(answer);
  const last = history[0] || arrival.homeRecord;
  const who = [
    arrival.name,
    arrival.fileNo || "no file no",
    arrival.age ? `${arrival.age}${(arrival.sex || "")[0] || ""}` : "",
    arrival.slot ? `Booked ${arrival.slot}` : "No slot",
  ]
    .filter(Boolean)
    .join(" · ");

  useEffect(() => {
    const opener = document.activeElement;
    body.current?.querySelector("input:not([disabled])")?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  const close = () => {
    if (!save.isPending) onClose();
  };

  const submit = async () => {
    setTouched(true);
    setError("");
    if (Object.keys(problems).length || save.isPending) return;
    try {
      await save.mutateAsync({ visitId: arrival.visitId, ...homePayload(answer) });
      onSaved(`Home sample saved for ${arrival.name}`);
      onClose();
    } catch (err) {
      setError(requestErrorOf(err, "Could not save the home sample"));
    }
  };

  return (
    <ConfirmModal
      open
      title={
        <span className="hs-title">
          <span className="hs-title__icon">
            <House size={18} aria-hidden="true" />
          </span>
          <span className="hs-title__text">
            <span>Home sample</span>
            <span className="hs-title__sub">{who}</span>
          </span>
        </span>
      }
      variant="brand"
      width={520}
      confirmLabel={save.isPending ? "Saving…" : "Save"}
      busy={save.isPending}
      error={error || null}
      onConfirm={submit}
      onCancel={close}
      message={
        <div ref={body} className="flow-root fset bill-ui hs-dialog">
          <HomeSampleFields
            value={answer}
            onChange={setAnswer}
            problems={problems}
            showErrors={touched}
          />

          {last && (
            <div className="hs-last">
              Last saved by {last.enteredBy || "someone"} at {istClock(last.enteredAt)}
              {history.length > 0 && (
                <>
                  {" · "}
                  <button
                    type="button"
                    className="hs-link"
                    aria-expanded={showHistory}
                    onClick={() => setShowHistory((s) => !s)}
                  >
                    History ({history.length})
                  </button>
                </>
              )}
            </div>
          )}
          {showHistory && (
            <ol className="hs-history" aria-label="Home sample history">
              {history.map((r) => (
                <li key={`${r.enteredAt}-${r.enteredBy}`}>
                  <span className="hs-history__when">
                    {istClock(r.enteredAt)} · {r.enteredBy || "—"}
                  </span>
                  {historyLine(r)}
                </li>
              ))}
            </ol>
          )}
        </div>
      }
    />
  );
}

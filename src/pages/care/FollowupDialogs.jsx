import { useId, useState } from "react";
import { CircleCheck, Clock, RotateCcw, Send, SkipForward } from "lucide-react";
import {
  CLOSE_OUTCOMES,
  NOT_AVAILABLE_REASONS,
  PENDING_REASONS,
  REASON_MAX,
  REASON_MIN,
} from "../../../shared/careFollowups.js";
import { requestErrorOf } from "../../components/billing/format";
import Dropdown from "../../components/ui/Dropdown";
import FormField from "../../components/ui/FormField";
import OptionCards from "../../components/ui/OptionCards";
import RequestDialog, { RequestFacts } from "../../components/billing/RequestDialog";
import {
  HOLD_DECISIONS,
  HOLD_DECISION_LABEL,
  HOLD_NOTE_MAX,
  HOLD_NOTE_MIN,
  NOTE_REQUIRED_DECISIONS,
} from "../../../shared/coordinatorHold.js";
import {
  useCloseFollowup,
  useCompleteHold,
  usePendingFollowup,
  useReopenFollowup,
  useSkipHold,
} from "../../queries/hooks/useCareFollowups";
import "./careFollowups.css";
import TextArea from "../../components/ui/TextArea.jsx";
import { doctorLabel } from "../../../shared/labOnly.js";

const asOptions = (reasons) => reasons.map((reason) => ({ value: reason, label: reason }));

function Shell({ title, icon, item, onClose, onSubmit, busy, submitLabel, error, children }) {
  return (
    <RequestDialog
      title={title}
      icon={icon}
      noValidate
      error={error}
      submitLabel={busy ? "Saving…" : submitLabel}
      submitDisabled={busy}
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <RequestFacts
        facts={[
          [
            "Patient",
            [item.patient.name, item.patient.fileNo || "no file no", item.patient.phone]
              .filter(Boolean)
              .join(" · "),
          ],
          ["For", item.target],
        ]}
      />
      {children}
    </RequestDialog>
  );
}

function ReasonField({ value, onChange, touched, label = "Reason (required)" }) {
  const id = useId();
  const errId = useId();
  const short = value.trim().length < REASON_MIN;
  return (
    <div className="fset__field">
      <label htmlFor={id}>{label}</label>
      <TextArea
        id={id}
        className="jb-assign"
        rows={3}
        maxLength={REASON_MAX}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(touched && short)}
        aria-describedby={touched && short ? errId : undefined}
      />
      {touched && short ? (
        <p id={errId} className="bill-dialog__error">
          Write the reason — at least 3 characters
        </p>
      ) : null}
    </div>
  );
}

export function OutcomeDialog({
  item,
  initial = "",
  doctors = [],
  suggestedDoctor = "",
  onClose,
  onDone,
}) {
  const save = useCloseFollowup();
  const [outcome, setOutcome] = useState(initial);
  const [preset, setPreset] = useState("");
  const [seenBy, setSeenBy] = useState(suggestedDoctor);
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const seenInHouse = outcome === "done";
  const missingDoctor = seenInHouse && !seenBy;
  const lead = seenInHouse ? (seenBy ? `Seen by ${doctorLabel(seenBy)}` : "") : preset;
  const fullReason = [lead, reason.trim()].filter(Boolean).join(" — ");
  const outcomeLabel = (o) =>
    o.value === "done" && seenBy ? `${o.label} — ${doctorLabel(seenBy)}` : o.label;
  const submit = async () => {
    setTouched(true);
    setError("");
    if (!outcome || missingDoctor || fullReason.length < REASON_MIN || save.isPending) return;
    try {
      await save.mutateAsync({ id: item.id, status: outcome, reason: fullReason });
      const chosen = CLOSE_OUTCOMES.find((o) => o.value === outcome);
      onDone(`${item.patient.name}: ${outcomeLabel(chosen)}`);
    } catch (e) {
      setError(requestErrorOf(e, "Could not save the outcome"));
    }
  };
  return (
    <Shell
      icon={CircleCheck}
      title={`Close follow-up — ${item.patient.name}`}
      item={item}
      onClose={onClose}
      onSubmit={submit}
      busy={save.isPending}
      submitLabel="Save outcome"
      error={error}
    >
      <OptionCards
        compact
        legend="What happened? (required)"
        options={CLOSE_OUTCOMES.map((o) => ({ value: o.value, label: outcomeLabel(o) }))}
        value={outcome}
        onSelect={(value) => {
          setOutcome(value);
          setPreset("");
        }}
      />
      {touched && !outcome ? (
        <p className="bill-dialog__error" role="alert">
          Choose what happened
        </p>
      ) : null}
      {seenInHouse && (
        <FormField
          label="Seen by (required)"
          error={touched && missingDoctor ? "Choose the doctor who saw the patient" : null}
        >
          <Dropdown
            value={seenBy}
            options={[
              { value: "", label: "Choose the doctor" },
              ...doctors.map((name) => ({ value: name, label: doctorLabel(name) })),
            ]}
            onChange={setSeenBy}
          />
        </FormField>
      )}
      {outcome === "not_available" && (
        <OptionCards
          compact
          legend="Common reasons"
          options={asOptions(NOT_AVAILABLE_REASONS)}
          value={preset}
          onSelect={setPreset}
        />
      )}
      <ReasonField
        value={reason}
        onChange={setReason}
        touched={touched && !missingDoctor && fullReason.length < REASON_MIN}
        label={lead ? "More detail (optional)" : "Reason (required)"}
      />
    </Shell>
  );
}

export function PendingDialog({ item, onClose, onDone }) {
  const save = usePendingFollowup();
  const [preset, setPreset] = useState(PENDING_REASONS[0]);
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const fullReason = [preset, reason.trim()].filter(Boolean).join(" — ");
  const submit = async () => {
    setTouched(true);
    setError("");
    if (fullReason.length < REASON_MIN || save.isPending) return;
    try {
      await save.mutateAsync({ id: item.id, reason: fullReason });
      onDone(`${item.patient.name}: pending — will book later`);
    } catch (e) {
      setError(requestErrorOf(e, "Could not mark the follow-up pending"));
    }
  };
  return (
    <Shell
      icon={Clock}
      title={`Mark pending — ${item.patient.name}`}
      item={item}
      onClose={onClose}
      onSubmit={submit}
      busy={save.isPending}
      submitLabel="Mark pending"
      error={error}
    >
      <OptionCards
        compact
        legend="What did the patient say?"
        options={asOptions(PENDING_REASONS)}
        value={preset}
        onSelect={setPreset}
      />
      <ReasonField
        value={reason}
        onChange={setReason}
        touched={touched && fullReason.length < REASON_MIN}
        label="More detail (optional)"
      />
      <p className="cfu-hint">
        Moves to the Pending list. You can still log calls and book it from there.
      </p>
    </Shell>
  );
}

export function ReopenDialog({ item, onClose, onDone }) {
  const save = useReopenFollowup();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const fromPending = item.status === "pending";
  const submit = async () => {
    setTouched(true);
    setError("");
    if (reason.trim().length < REASON_MIN || save.isPending) return;
    try {
      await save.mutateAsync({ id: item.id, reason: reason.trim() });
      onDone(`${item.patient.name}: ${fromPending ? "back to Open" : "reopened"}`);
    } catch (e) {
      setError(requestErrorOf(e, "Could not reopen"));
    }
  };
  return (
    <Shell
      icon={RotateCcw}
      title={`${fromPending ? "Move back to Open" : "Reopen follow-up"} — ${item.patient.name}`}
      item={item}
      onClose={onClose}
      onSubmit={submit}
      busy={save.isPending}
      submitLabel={fromPending ? "Move to Open" : "Reopen"}
      error={error}
    >
      <ReasonField value={reason} onChange={setReason} touched={touched} />
    </Shell>
  );
}

const holdItem = (row) => ({
  patient: { name: row.name, fileNo: row.fileNo, phone: row.phone },
  target: row.referrals.map((r) => r.target).join(" · ") || "Referral",
});

function HoldNoteField({ value, onChange, required, invalid }) {
  const id = useId();
  const errId = useId();
  return (
    <div className="fset__field">
      <label htmlFor={id}>{required ? "Note (required)" : "Note (optional)"}</label>
      <TextArea
        id={id}
        className="jb-assign"
        rows={3}
        maxLength={HOLD_NOTE_MAX}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={invalid}
        aria-describedby={invalid ? errId : undefined}
      />
      {invalid ? (
        <p id={errId} className="bill-dialog__error">
          Write what was decided — at least {HOLD_NOTE_MIN} characters
        </p>
      ) : null}
    </div>
  );
}

export function HoldDoneDialog({ row, onClose, onDone }) {
  const save = useCompleteHold();
  const [decision, setDecision] = useState("");
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const needsNote = NOTE_REQUIRED_DECISIONS.includes(decision);
  const noteShort = needsNote && note.trim().length < HOLD_NOTE_MIN;
  const submit = async () => {
    setTouched(true);
    setError("");
    if (!decision || noteShort || save.isPending) return;
    try {
      await save.mutateAsync({ visitId: row.visitId, decision, note: note.trim() || null });
      onDone(`${row.name}: ${HOLD_DECISION_LABEL[decision]} — sent to the Rx desk`);
    } catch (e) {
      setError(requestErrorOf(e, "Could not send the patient on"));
    }
  };
  return (
    <Shell
      icon={Send}
      title={`Send to Prescription Explain — ${row.name}`}
      item={holdItem(row)}
      onClose={onClose}
      onSubmit={submit}
      busy={save.isPending}
      submitLabel="Done — send to Rx desk"
      error={error}
    >
      <OptionCards
        compact
        legend="What was decided? (required)"
        options={HOLD_DECISIONS}
        value={decision}
        onSelect={setDecision}
      />
      {touched && !decision ? (
        <p className="bill-dialog__error" role="alert">
          Choose what was decided
        </p>
      ) : null}
      <HoldNoteField
        value={note}
        onChange={setNote}
        required={needsNote}
        invalid={Boolean(touched && noteShort)}
      />
      <p className="cfu-hint">
        The patient goes on to Prescription Explain. Their follow-up stays on this list
        {decision === "call_later" ? " so the calls carry on" : ""}.
      </p>
    </Shell>
  );
}

export function HoldSkipDialog({ row, onClose, onDone }) {
  const save = useSkipHold();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const short = reason.trim().length < HOLD_NOTE_MIN;
  const submit = async () => {
    setTouched(true);
    setError("");
    if (short || save.isPending) return;
    try {
      await save.mutateAsync({ visitId: row.visitId, reason: reason.trim() });
      onDone(`${row.name}: sent on without the Care Coordinator`);
    } catch (e) {
      setError(requestErrorOf(e, "Could not send the patient on"));
    }
  };
  return (
    <Shell
      icon={SkipForward}
      title={`Send on without the Care Coordinator — ${row.name}`}
      item={holdItem(row)}
      onClose={onClose}
      onSubmit={submit}
      busy={save.isPending}
      submitLabel="Send on"
      error={error}
    >
      <HoldNoteField
        value={reason}
        onChange={setReason}
        required
        invalid={Boolean(touched && short)}
      />
      <p className="cfu-hint">Recorded with your name. The referral stays on Follow-ups.</p>
    </Shell>
  );
}

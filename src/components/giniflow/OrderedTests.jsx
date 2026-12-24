import { CalendarDays } from "lucide-react";
import Ico from "./Ico";
import { useEffect, useRef, useState } from "react";
import CancelTestControl from "./CancelTestControl";
import TeamNote from "./TeamNote";
import TeamNoteInput from "./TeamNoteInput";
import TestOrderDialog, { urgencyWhen } from "./TestOrderDialog";
import {
  CANCELLABLE_ORDER_STATUSES,
  ORDERING_CANCEL_REASONS,
} from "../../../shared/testCancelReasons.js";

const spaced = (value) => String(value || "").replace(/_/g, " ");

const orderedAt = (iso) =>
  iso
    ? new Date(iso).toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
      })
    : "";

const cancellable = (order) =>
  order.payment_status === "pending" && CANCELLABLE_ORDER_STATUSES.includes(order.sample_status);

const lockedReason = (order) =>
  order.payment_status === "pending"
    ? "already being processed, so it cannot be cancelled here"
    : "paid — reception cancels these";

function OrderNote({ order, readOnly, saveNote, onToast, autoSaveMs }) {
  const [draft, setDraft] = useState(null);
  const lastSent = useRef(null);
  const sendRef = useRef(null);
  sendRef.current = (text) =>
    saveNote.mutate(
      { orderId: order.id, note: text },
      { onError: (err) => onToast(err?.response?.data?.error || "The note was not saved") },
    );
  const savedText = order.team_note?.text || "";
  useEffect(() => {
    if (!autoSaveMs || draft === null) return undefined;
    const text = draft.trim();
    if (text === savedText.trim() || text === lastSent.current) return undefined;
    const timer = setTimeout(() => {
      lastSent.current = text;
      sendRef.current(text);
    }, autoSaveMs);
    return () => clearTimeout(timer);
  }, [autoSaveMs, draft, savedText]);

  const save = (e) => {
    e.preventDefault();
    saveNote.mutate(
      { orderId: order.id, note: draft.trim() },
      {
        onSuccess: () => {
          setDraft(null);
          onToast(draft.trim() ? "Staff note saved" : "Staff note removed");
        },
        onError: (err) => onToast(err?.response?.data?.error || "The note was not saved"),
      },
    );
  };

  if (draft !== null) {
    return (
      <form onSubmit={save}>
        <TeamNoteInput value={draft} onChange={setDraft} label="Staff note" />
        <div className="tst-noteacts">
          <button type="submit" className="btn-sm on" disabled={saveNote.isPending}>
            {saveNote.isPending ? "Saving…" : "Save note"}
          </button>
          <button type="button" className="btn-sm" onClick={() => setDraft(null)}>
            Back
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="tst-noteacts">
      <TeamNote note={order.team_note} />
      {!readOnly && (
        <button
          type="button"
          className="btn-sm"
          onClick={() => setDraft(order.team_note?.text || "")}
        >
          {order.team_note ? "Edit note" : "+ Staff note"}
        </button>
      )}
    </div>
  );
}

function MoveOrderDialog({
  order,
  patient,
  allowToday,
  nextVisitDate,
  reschedule,
  onClose,
  onToast,
}) {
  const [urgency, setUrgency] = useState(null);
  const [error, setError] = useState(null);

  const confirm = () => {
    setError(null);
    reschedule.mutate(
      { orderId: order.id, urgency },
      {
        onSuccess: () => {
          onToast(`${order.tests.length} tests moved to ${urgencyWhen(urgency, nextVisitDate)}`);
          onClose();
        },
        onError: (e) => setError(e?.response?.data?.error || "The date was not changed"),
      },
    );
  };

  return (
    <TestOrderDialog
      open
      moving
      patient={patient}
      tests={order.tests}
      urgency={urgency}
      currentUrgency={order.urgency}
      allowToday={allowToday}
      nextVisitDate={nextVisitDate}
      busy={reschedule.isPending}
      error={error}
      onUrgency={setUrgency}
      onConfirm={confirm}
      onCancel={onClose}
    />
  );
}

export default function OrderedTests({
  orders,
  readOnly,
  removeTest,
  saveNote,
  reschedule,
  onToast,
  patient,
  nextVisitDate = null,
  allowToday = true,
  freshIds = [],
  autoSaveMs = null,
}) {
  const [moving, setMoving] = useState(null);
  const listed = (orders || []).filter((o) => o.tests.length);
  if (!listed.length) return null;

  const cancel = (order, test, body, done) =>
    removeTest.mutate(
      { orderId: order.id, testId: test.id, reason: body.reason, note: body.note },
      {
        onSuccess: () => {
          done();
          onToast(`${test.name} cancelled`);
        },
        onError: (e) => onToast(e?.response?.data?.error || `${test.name} was not cancelled`),
      },
    );

  const cancelAll = (order, body, done) =>
    removeTest.mutate(
      { orderId: order.id, reason: body.reason, note: body.note },
      {
        onSuccess: () => {
          done();
          onToast(`All ${order.tests.length} tests cancelled`);
        },
        onError: (e) => onToast(e?.response?.data?.error || "The tests were not cancelled"),
      },
    );

  return (
    <div className="tst-existing" role="group" aria-label="Tests already ordered">
      {listed.map((order) => {
        const open = cancellable(order);
        const fresh = freshIds.includes(order.id);
        return (
          <div key={order.id} className={`tst-ordered${fresh ? " is-new" : ""}`}>
            <div className="tst-ordered-head">
              <span className={`tst-when tst-when--${order.urgency}`}>
                <Ico as={CalendarDays} size={12} /> {urgencyWhen(order.urgency, nextVisitDate)}
              </span>
              {fresh && <span className="tst-justnow">Just ordered</span>}
              <span>
                <strong>{order.tests.length} ordered</strong>
                {order.created_at && ` · ${orderedAt(order.created_at)}`} · payment{" "}
                {spaced(order.payment_status)}
                {order.sample_status !== "payment_pending" && ` · ${spaced(order.sample_status)}`}
                {!readOnly && !open && (
                  <em className="tst-ordered-note"> · {lockedReason(order)}</em>
                )}
              </span>
              {!readOnly && open && reschedule && (
                <span className="tst-ordered-acts">
                  <button
                    type="button"
                    className="btn-sm"
                    disabled={reschedule.isPending || removeTest.isPending}
                    onClick={() => setMoving(order)}
                  >
                    Change date
                  </button>
                  {order.items?.length > 1 && (
                    <CancelTestControl
                      what={`all ${order.items.length} tests`}
                      label="Cancel all"
                      reasons={ORDERING_CANCEL_REASONS}
                      busy={removeTest.isPending}
                      onCancel={(body, done) => cancelAll(order, body, done)}
                    />
                  )}
                </span>
              )}
            </div>
            {(order.items || []).map((test) => (
              <div key={test.id} className="test-row tst-ordered-row">
                <span className="tr-name">{test.name}</span>
                {!readOnly && open && (
                  <CancelTestControl
                    what={test.name}
                    reasons={ORDERING_CANCEL_REASONS}
                    busy={removeTest.isPending}
                    onCancel={(body, done) => cancel(order, test, body, done)}
                  />
                )}
              </div>
            ))}
            <OrderNote
              order={order}
              readOnly={readOnly}
              saveNote={saveNote}
              onToast={onToast}
              autoSaveMs={autoSaveMs}
            />
          </div>
        );
      })}
      {moving && (
        <MoveOrderDialog
          order={moving}
          patient={patient}
          allowToday={allowToday}
          nextVisitDate={nextVisitDate}
          reschedule={reschedule}
          onClose={() => setMoving(null)}
          onToast={onToast}
        />
      )}
    </div>
  );
}

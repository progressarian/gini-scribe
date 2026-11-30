import { useState } from "react";
import CancelTestControl from "./CancelTestControl";
import TeamNote from "./TeamNote";
import TeamNoteInput from "./TeamNoteInput";
import {
  CANCELLABLE_ORDER_STATUSES,
  ORDERING_CANCEL_REASONS,
} from "../../../shared/testCancelReasons.js";

const spaced = (value) => String(value || "").replace(/_/g, " ");

const cancellable = (order) =>
  order.payment_status === "pending" && CANCELLABLE_ORDER_STATUSES.includes(order.sample_status);

const lockedReason = (order) =>
  order.payment_status === "pending"
    ? "already being processed, so it cannot be cancelled here"
    : "paid — reception cancels these";

function OrderNote({ order, readOnly, saveNote, onToast }) {
  const [draft, setDraft] = useState(null);

  const save = (e) => {
    e.preventDefault();
    saveNote.mutate(
      { orderId: order.id, note: draft.trim() },
      {
        onSuccess: () => {
          setDraft(null);
          onToast(draft.trim() ? "✓ Staff note saved" : "✓ Staff note removed");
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

export default function OrderedTests({ orders, readOnly, removeTest, saveNote, onToast }) {
  const listed = (orders || []).filter((o) => o.tests.length);
  if (!listed.length) return null;

  const cancel = (order, test, body, done) =>
    removeTest.mutate(
      { orderId: order.id, testId: test.id, reason: body.reason, note: body.note },
      {
        onSuccess: () => {
          done();
          onToast(`✓ ${test.name} cancelled`);
        },
        onError: (e) => onToast(e?.response?.data?.error || `${test.name} was not cancelled`),
      },
    );

  return (
    <div className="tst-existing" role="group" aria-label="Tests already ordered">
      {listed.map((order) => {
        const open = cancellable(order);
        return (
          <div key={order.id} className="tst-ordered">
            <div>
              <strong>{order.tests.length} already ordered</strong> · {spaced(order.urgency)} ·
              payment {spaced(order.payment_status)}
              {order.sample_status !== "payment_pending" && ` · ${spaced(order.sample_status)}`}
              {!readOnly && !open && <em className="tst-ordered-note"> · {lockedReason(order)}</em>}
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
            <OrderNote order={order} readOnly={readOnly} saveNote={saveNote} onToast={onToast} />
          </div>
        );
      })}
    </div>
  );
}

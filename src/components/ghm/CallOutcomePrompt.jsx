import { useEffect, useState } from "react";
import { PhoneCall, PhoneOff } from "lucide-react";
import { ATTEMPT_OUTCOMES } from "../../../shared/callStatuses.js";
import { useLogCallAttempt, useUnloggedCalls } from "../../queries/hooks/useGhm";
import { toast } from "../../stores/uiStore";
import Dropdown from "../ui/Dropdown.jsx";
import "./CallOutcomePrompt.css";

const QUICK = ["called", "not_picked", "busy", "not_reachable", "call_later"];
const QUICK_OUTCOMES = QUICK.map((v) => ATTEMPT_OUTCOMES.find((s) => s.value === v));
const MORE_OUTCOMES = ATTEMPT_OUTCOMES.filter(
  (s) => s.value !== "rescheduled" && !QUICK.includes(s.value),
);

const keyOf = (call) => `${call.appointment_id}:${call.ended_at}`;

const endedAt = (ts) =>
  new Date(ts).toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });

const nameOf = (call) => call.patient_name || "Unnamed patient";

function CallIdentity({ call }) {
  return (
    <p className="call-outcome__who">
      <span className="call-outcome__name" title={nameOf(call)}>
        {nameOf(call)}
      </span>
      {call.file_no && <span className="call-outcome__meta">UHID {call.file_no}</span>}
      {call.ended_at && (
        <span className="call-outcome__meta">Call ended {endedAt(call.ended_at)}</span>
      )}
    </p>
  );
}

function OutcomeButtons({ call, onLog, busy }) {
  return (
    <div
      className="call-outcome__actions"
      role="group"
      aria-label={`Call status for ${nameOf(call)}`}
    >
      {QUICK_OUTCOMES.map((s) => (
        <button
          key={s.value}
          type="button"
          className={`call-outcome__btn call-outcome__btn--${s.color}`}
          disabled={busy}
          onClick={() => onLog(call, s)}
        >
          {s.label}
        </button>
      ))}
      <Dropdown
        value=""
        options={MORE_OUTCOMES}
        onChange={(v) => {
          const outcome = MORE_OUTCOMES.find((s) => s.value === v);
          if (outcome) onLog(call, outcome);
        }}
        placeholder="More…"
        ariaLabel={`Other call status for ${nameOf(call)}`}
        variant="cell"
        disabled={busy}
      />
    </div>
  );
}

export default function CallOutcomePrompt() {
  const unlogged = useUnloggedCalls();
  const calls = unlogged.data || [];
  const logCall = useLogCallAttempt();
  const [seen, setSeen] = useState(null);
  const [listOpen, setListOpen] = useState(false);

  useEffect(() => {
    if (seen === null && unlogged.isSuccess) setSeen(new Set(calls.map(keyOf)));
  }, [seen, unlogged.isSuccess, calls]);

  useEffect(() => {
    if (listOpen && !calls.length) setListOpen(false);
  }, [listOpen, calls.length]);

  const markSeen = (list) =>
    setSeen((prev) => {
      const next = new Set(prev || []);
      for (const c of list) next.add(keyOf(c));
      return next;
    });

  const fresh = seen && !listOpen ? calls.find((c) => !seen.has(keyOf(c))) : null;

  const busyFor = (call) =>
    logCall.isPending && logCall.variables?.appointment_id === call.appointment_id;

  const log = (call, outcome) =>
    logCall.mutate(
      { appointment_id: call.appointment_id, outcome: outcome.value },
      {
        onSuccess: () => {
          markSeen([call]);
          toast(`Call status saved for ${nameOf(call)}: ${outcome.label}.`, "success");
        },
        onError: (e) =>
          toast(
            e?.response?.data?.error || "Could not save the call status. Please try again.",
            "error",
          ),
      },
    );

  const openList = () => {
    markSeen(calls);
    setListOpen((v) => !v);
  };

  const closeOnEscape = (onClose) => (e) => {
    if (e.key === "Escape") onClose();
  };

  return (
    <>
      {calls.length > 0 && (
        <button
          type="button"
          className={`btn btn--ghost call-outcome__chip ${listOpen ? "btn--on" : ""}`}
          aria-expanded={listOpen}
          aria-controls="call-outcome-list"
          onClick={openList}
          title="Calls you made today that still have no call status"
        >
          <PhoneOff size={14} aria-hidden="true" />
          <span>
            {calls.length} call{calls.length === 1 ? "" : "s"} need a status
          </span>
        </button>
      )}

      {fresh && (
        <section
          className="call-outcome"
          aria-labelledby="call-outcome-title"
          aria-live="polite"
          onKeyDown={closeOnEscape(() => markSeen([fresh]))}
        >
          <header className="call-outcome__head">
            <PhoneCall size={16} aria-hidden="true" />
            <h2 id="call-outcome-title" className="call-outcome__title">
              Call ended. How did it go?
            </h2>
          </header>
          <CallIdentity call={fresh} />
          <OutcomeButtons call={fresh} onLog={log} busy={busyFor(fresh)} />
          <footer className="call-outcome__foot">
            <button type="button" className="btn btn--ghost" onClick={() => markSeen([fresh])}>
              Later
            </button>
          </footer>
        </section>
      )}

      {listOpen && calls.length > 0 && (
        <section
          id="call-outcome-list"
          className="call-outcome call-outcome--list"
          aria-labelledby="call-outcome-list-title"
          onKeyDown={closeOnEscape(() => setListOpen(false))}
        >
          <header className="call-outcome__head">
            <PhoneOff size={16} aria-hidden="true" />
            <h2 id="call-outcome-list-title" className="call-outcome__title">
              Your calls today without a status
            </h2>
          </header>
          <ul className="call-outcome__items">
            {calls.map((call) => (
              <li key={keyOf(call)} className="call-outcome__item">
                <CallIdentity call={call} />
                <OutcomeButtons call={call} onLog={log} busy={busyFor(call)} />
              </li>
            ))}
          </ul>
          <footer className="call-outcome__foot">
            <button type="button" className="btn btn--ghost" onClick={() => setListOpen(false)}>
              Close
            </button>
          </footer>
        </section>
      )}
    </>
  );
}

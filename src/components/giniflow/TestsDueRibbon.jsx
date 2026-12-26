import { useId, useState } from "react";
import { requestErrorOf } from "../billing/format";
import { useDecideTestsDue, useTestsDue } from "../../queries/hooks/useTestsDue";
import { TEST_URGENCY, testUrgencyLabel } from "../../pages/giniflow/consult/testSearch";
import { agoLabel, lastDoneText } from "../../lib/testsDueText.js";
import StationSelect from "./StationSelect";
import "./testsDue.css";

const URGENCY_OPTIONS = TEST_URGENCY.map(({ key, label }) => ({ value: key, label }));

export default function TestsDueRibbon({ visitId, station, enabled, onToast }) {
  const { data } = useTestsDue(visitId, station, enabled);
  const due = enabled ? data?.due || [] : [];
  return due.length ? (
    <Ribbon
      key={visitId}
      visitId={visitId}
      station={station}
      due={due}
      visitDate={data.visitDate}
      onToast={onToast}
    />
  ) : null;
}

function Ribbon({ visitId, station, due, visitDate, onToast }) {
  const decide = useDecideTestsDue(visitId, station);
  const [urgency, setUrgency] = useState("today");
  const [pending, setPending] = useState(null);
  const urgencyId = useId();

  const submit = async (order, decline, what) => {
    if (decide.isPending) return;
    setPending(what);
    try {
      const result = await decide.mutateAsync({
        order,
        decline,
        urgency: order.length ? urgency : null,
      });
      if (result.ordered.length) {
        onToast?.(
          result.reachesReceptionToday
            ? `${result.ordered.join(", ")} added — sent to reception`
            : `${result.ordered.join(", ")} added for ${testUrgencyLabel(urgency).toLowerCase()}`,
        );
      } else {
        onToast?.(`${result.declined.join(", ")} not ordered this visit`);
      }
    } catch (err) {
      onToast?.(requestErrorOf(err, "Couldn't add that test. Try again."));
    } finally {
      setPending(null);
    }
  };

  const keys = due.map((t) => t.key);
  const busy = decide.isPending;

  return (
    <section className="tdue-ribbon" aria-label="Tests due">
      <strong className="tdue-ribbon__title">Tests due</strong>
      <ul className="tdue-ribbon__list">
        {due.map((t) => {
          const ago = agoLabel(t.lastDone, visitDate);
          return (
            <li key={t.key} className="tdue-ribbon__item" title={lastDoneText(t, visitDate)}>
              <span>
                <b>{t.label}</b>
                {ago ? ` · last ${ago}` : ""}
              </span>
              <button
                type="button"
                className="st-btn st-btn-g"
                disabled={busy}
                aria-label={`Add ${t.label} to tests`}
                onClick={() => submit([t.key], [], t.key)}
              >
                {pending === t.key ? "Adding…" : "+ Add"}
              </button>
            </li>
          );
        })}
      </ul>
      <span className="tdue-ribbon__acts">
        <label htmlFor={urgencyId} id={`${urgencyId}-label`}>
          For
        </label>
        <StationSelect
          id={urgencyId}
          className="st-dd--urgency"
          value={urgency}
          disabled={busy}
          options={URGENCY_OPTIONS}
          onChange={setUrgency}
        />
        {due.length > 1 && (
          <button
            type="button"
            className="st-btn st-btn-grn"
            disabled={busy}
            onClick={() => submit(keys, [], "all")}
          >
            {pending === "all" ? "Adding…" : `Add all ${due.length}`}
          </button>
        )}
        <button
          type="button"
          className="st-btn st-btn-ghost"
          disabled={busy}
          onClick={() => submit([], keys, "none")}
        >
          {pending === "none" ? "Saving…" : "Not needed"}
        </button>
      </span>
    </section>
  );
}

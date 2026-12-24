import { useId } from "react";
import { rupees } from "../format";
import { cashTyped, countState, gapText } from "../staff/staffText";
import { NOTES } from "./counterForm";
import { MODE_ICON } from "./shift/modeIcons";
import "./shift/shift.css";

const COUNT_LABEL = {
  cash: "Counted cash",
  card: "Card machine total",
  upi: "UPI app total",
};

function MatchRow({ row, readOnly, warning, onTyped }) {
  const id = useId();
  const Icon = MODE_ICON[row.mode];
  const shownProblem = !readOnly && row.typed && row.problem;
  const message = shownProblem || warning;
  const placeholder = row.mode !== "cash" && row.expected === 0 ? "0" : undefined;
  return (
    <tr>
      <th scope="row">
        <span className="shc-method">
          <span className="shc-icon">
            <Icon size={15} aria-hidden="true" />
          </span>
          {row.label}
        </span>
      </th>
      <td className="bc-shift__num">{rupees(row.expected)}</td>
      <td>
        <label className="sr-only" htmlFor={id}>
          {COUNT_LABEL[row.mode]}
        </label>
        <input
          id={id}
          className="bc-field__in shc-match__in"
          inputMode="decimal"
          autoComplete="off"
          placeholder={placeholder}
          value={readOnly ? row.amount.toFixed(2) : row.typed}
          readOnly={readOnly}
          aria-invalid={shownProblem ? true : undefined}
          aria-describedby={message ? `${id}-msg` : undefined}
          onChange={(e) => onTyped(cashTyped(e.target.value))}
        />
        {message ? (
          <span
            id={`${id}-msg`}
            className={`shc-match__msg ${shownProblem ? "bc-err" : "bc-warn"}`}
            role={shownProblem ? "alert" : "status"}
          >
            {message}
          </span>
        ) : null}
      </td>
      <td>
        <span className={`shc-gap shc-gap--${countState(row.difference)}`}>
          {row.difference === null && !row.typed
            ? row.problem
              ? "To count"
              : "Not matched"
            : gapText(row.difference, rupees)}
        </span>
      </td>
    </tr>
  );
}

export default function CountCashFields({ count, action }) {
  const byNotesId = `${useId()}-bynotes`;
  const { note, notes, byNotes, countedAmount } = count;
  return (
    <>
      <table className="ltable shc-match" aria-label="Match the money">
        <thead>
          <tr>
            <th scope="col">Method</th>
            <th scope="col" className="bc-shift__num">
              Expected
            </th>
            <th scope="col">Counted</th>
            <th scope="col">Result</th>
          </tr>
        </thead>
        <tbody>
          {count.rows.map((row) => (
            <MatchRow
              key={row.mode}
              row={row}
              readOnly={row.mode === "cash" && byNotes}
              warning={row.mode === "cash" ? count.countWarning : null}
              onTyped={(next) => count.setTyped(row.mode, next)}
            />
          ))}
        </tbody>
      </table>
      <details className="bc-notes" open={byNotes || undefined}>
        <summary>Count by notes (optional)</summary>
        <div className="bc-notes__grid" role="group" aria-label="Note count">
          {NOTES.map((value) => (
            <label key={value} className="bc-field">
              <span className="bc-field__lbl">₹{value} notes</span>
              <input
                className="bc-field__in"
                inputMode="numeric"
                value={notes[value] ?? ""}
                onChange={(e) =>
                  count.setNotes({ [value]: e.target.value.replace(/\D/g, "").slice(0, 6) })
                }
              />
            </label>
          ))}
          <label className="bc-field">
            <span className="bc-field__lbl">Coins (₹)</span>
            <input
              className="bc-field__in"
              inputMode="decimal"
              value={notes.coins ?? ""}
              onChange={(e) => count.setNotes({ coins: cashTyped(e.target.value) })}
            />
          </label>
        </div>
        {byNotes && (
          <div className="bc-hint" id={byNotesId}>
            The counted cash is the note count: {rupees(countedAmount)}.{" "}
            <button type="button" className="bc-linkbtn" onClick={count.clearNotes}>
              Clear the note count
            </button>
          </div>
        )}
      </details>
      <div className="bc-head__row">
        <label className="bc-field">
          <span className="bc-field__lbl">Note</span>
          <input
            className="bc-field__in"
            maxLength={280}
            value={note}
            onChange={(e) => count.setNote(e.target.value)}
          />
        </label>
        {action}
      </div>
    </>
  );
}

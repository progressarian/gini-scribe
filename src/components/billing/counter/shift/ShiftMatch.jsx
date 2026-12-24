import { useState } from "react";
import { Link } from "react-router-dom";
import ConfirmModal from "../../../ui/ConfirmModal";
import { useCurrentShift } from "../../../../queries/hooks/useBilling";
import { errorOf, rupees } from "../../format";
import { clock, gapText } from "../../staff/staffText";
import CountCashFields from "../CountCashFields";
import { shiftStateText } from "../lineText";
import OpenShiftForm from "../OpenShiftForm";
import { istDay, shiftReminder } from "../shiftReminder";
import { useCloseShiftForm } from "../useCloseShiftForm";

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function Drawer({ shift }) {
  const rows = [
    ["Opening cash", shift.opening_cash],
    ["Cash collected", shift.collected.cash],
    ["Cash paid back", shift.refunded.cash],
    ...(shift.pharmacy.cash_collected
      ? [["Pharmacy cash collected", shift.pharmacy.cash_collected]]
      : []),
    ...(shift.pharmacy.cash_refunded
      ? [["Pharmacy cash paid back", shift.pharmacy.cash_refunded]]
      : []),
    ["Expected in the drawer", shift.expected_cash],
  ];
  return (
    <table className="ltable bc-totals bc-totals--drawer" aria-label="Drawer">
      <tbody>
        {rows.map(([label, value]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td>{rupees(value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const closedText = (closed) =>
  [
    `Shift closed. Cash expected ${rupees(closed.expected_cash)}, counted ${rupees(
      closed.counted_cash,
    )}: ${gapText(closed.difference, rupees)}.`,
    `Card: ${gapText(closed.tally.card.difference, rupees)}.`,
    `UPI: ${gapText(closed.tally.upi.difference, rupees)}.`,
    "The handover is recorded.",
  ].join(" ");

export default function ShiftMatch({ onShowDates, shownFrom }) {
  const { data: shift, isLoading, isError, refetch } = useCurrentShift();
  const count = useCloseShiftForm(shift);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState(null);
  const [closed, setClosed] = useState(null);
  const reminder = shiftReminder(shift);

  const close = async () => {
    setError(null);
    try {
      setClosed(await count.close());
      setClosing(false);
    } catch (e) {
      setError(errorOf(e, "That shift could not be closed"));
    }
  };

  const openedDay = shift?.is_open ? istDay(shift.opened_at) : null;

  return (
    <div className="bc-card shc-matchcard">
      <header className="bc-shift__head">
        <h3 className="bc-card__title">Your shift: match and close</h3>
        {!isLoading && !isError && (
          <span className={`badge ${shift?.is_open ? "b-grn" : "b-amb"}`}>
            {shiftStateText(Boolean(shift?.is_open))}
          </span>
        )}
      </header>

      {isLoading && <div className="empty-note">Loading…</div>}
      {isError && (
        <div className="bc-err" role="alert">
          Could not load your shift.{" "}
          <button type="button" className="bc-linkbtn" onClick={() => refetch()}>
            Try again
          </button>
        </div>
      )}

      {!isLoading && !isError && !shift?.is_open && (
        <>
          <div className="bc-hint">
            No shift is open. Cash can still be taken and paid back; open a shift only to count the
            drawer.
          </div>
          <OpenShiftForm form={count.form} onOpening={() => setClosed(null)} />
        </>
      )}

      {shift?.is_open && (
        <>
          {reminder === "earlier" && (
            <div className="bc-pastday" role="alert">
              <span>
                <strong>This shift has been open since {clock(shift.opened_at)}.</strong> The
                expected amounts below cover every day since then. Close it, then open a new shift
                for today, so each day is handed over on its own.
              </span>
            </div>
          )}
          {reminder === "day_end" && (
            <div className="bc-hint" role="status">
              End of the day: match the money and close your shift before you leave.
            </div>
          )}
          <div className="bc-hint">
            Since the shift opened, {clock(shift.opened_at)} ·{" "}
            {plural(shift.payment_count, "payment")} on {plural(shift.bill_count, "bill")}
            {shift.refund_count ? ` · ${plural(shift.refund_count, "refund")} paid out` : ""}
            {shift.deposits.count
              ? ` · ${plural(shift.deposits.count, "deposit")} taken (${rupees(shift.deposits.received)}, included)`
              : ""}{" "}
            {openedDay !== shownFrom ? (
              <button type="button" className="bc-linkbtn" onClick={() => onShowDates(openedDay)}>
                Show this shift&apos;s dates in the list
              </button>
            ) : null}
          </div>
          <div className="bc-shiftgrid">
            <div className="bc-shiftgrid__money">
              <h4 className="bc-shift__sub">Cash in the drawer</h4>
              <Drawer shift={shift} />
            </div>
            <div className="bc-shiftgrid__close">
              <h4 className="bc-shift__sub">Match and close</h4>
              <CountCashFields
                count={count}
                action={
                  <button
                    type="button"
                    className="st-btn st-btn-grn"
                    disabled={!count.canClose}
                    onClick={() => {
                      setError(null);
                      setClosed(null);
                      setClosing(true);
                    }}
                  >
                    Close shift
                  </button>
                }
              />
            </div>
          </div>
        </>
      )}

      {closed && (
        <div className="bc-note" role="status">
          {closedText(closed)}{" "}
          <Link to={`/billing/shift-slip/${closed.id}`} target="_blank" rel="noopener">
            Print the handover slip
          </Link>
        </div>
      )}

      <ConfirmModal
        open={closing}
        title="Close this shift?"
        confirmLabel="Close the shift"
        cancelLabel="Keep it open"
        busy={count.pending}
        error={error}
        message={
          <>
            <ul className="shc-confirm">
              {count.rows.map((row) => (
                <li key={row.mode}>
                  {row.label}: expected {rupees(row.expected)}
                  {row.difference === null
                    ? ", not matched"
                    : `, counted ${rupees(row.amount)} · ${gapText(row.difference, rupees)}`}
                </li>
              ))}
            </ul>
            {count.countWarning ? <div className="bc-warn">{count.countWarning}</div> : null}
            <div>No more cash can be taken on this shift once it is closed.</div>
          </>
        }
        onCancel={() => setClosing(false)}
        onConfirm={close}
      />
    </div>
  );
}

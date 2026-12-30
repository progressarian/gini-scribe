import { Fragment } from "react";
import { fromPaise } from "../format";
import { when } from "../importText";
import { paidBackText } from "./lineText";
import InfoTip from "../../ui/InfoTip";
import "./deposits.css";

const CREDIT_TITLE = {
  discount: "Discount after the bill was final",
  consultant_change: "Consultant changed",
  cancel_charge: "Cancelled after collection",
};

function whatHappened(event) {
  if (event.kind === "paid") {
    const balance =
      event.deposit_balance === null ? "" : ` — balance ${fromPaise(event.deposit_balance)}`;
    return `${paidBackText(event, fromPaise)}${balance}`;
  }
  if (event.kind === "reverted") {
    const what = event.credit_kind === "discount" ? "Discount cancelled" : "Refund cancelled";
    return event.paid_back
      ? `${what} — ${fromPaise(event.paid_back)} back with the hospital`
      : `${what} — no money had been paid back`;
  }
  return CREDIT_TITLE[event.credit_kind] ?? "Refund";
}

const changeText = (change) => {
  if (!change) return "—";
  return `${change > 0 ? "+" : "−"}${fromPaise(Math.abs(change))}`;
};

const factsOf = (event) =>
  [
    ["When", when(event.at)],
    ["Credit note", event.credit_note_no],
    ["Items", event.items?.join(", ")],
    ["Reason", event.reason],
    ["Reference", event.reference],
  ].filter(([, value]) => value);

export function Facts({ facts }) {
  return (
    <dl className="bc-facts">
      {facts.map(([label, value]) => (
        <div key={label} className="bc-facts__row">
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function CreditHistory({ history, actionsOf }) {
  if (!history?.events.length) return null;
  return (
    <div className="bc-refund__note">
      <h4 className="bc-field__lbl">Credit history</h4>
      <div className="ltablewrap bc-credits">
        <table className="ltable" aria-label="Credit history">
          <thead>
            <tr>
              <th scope="col">What happened</th>
              <th scope="col">By</th>
              <th scope="col" className="bc-deposits__num">
                Change
              </th>
              <th scope="col" className="bc-deposits__num">
                Bill after
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Bill total</td>
              <td>—</td>
              <td className="bc-deposits__num">—</td>
              <td className="bc-deposits__num">{fromPaise(history.bill_total)}</td>
            </tr>
            {history.events.map((event, index) => {
              const title = whatHappened(event);
              const actions = actionsOf?.(event);
              return (
                <Fragment key={`${event.credit_note_no}-${event.kind}-${index}`}>
                  <tr className={actions ? "bc-credits__event" : undefined}>
                    <td>
                      <span className="info-tip-row">
                        {title}
                        <InfoTip label={`${title} on ${event.credit_note_no}`}>
                          <Facts facts={factsOf(event)} />
                        </InfoTip>
                      </span>
                    </td>
                    <td>{event.by ?? "—"}</td>
                    <td className="bc-deposits__num">{changeText(event.change)}</td>
                    <td className="bc-deposits__num">{fromPaise(event.net)}</td>
                  </tr>
                  {actions && (
                    <tr>
                      <td colSpan={4} className="bc-credits__acts">
                        {actions}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={3}>
                Bill after credits
              </th>
              <td className="bc-deposits__num">{fromPaise(history.net)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

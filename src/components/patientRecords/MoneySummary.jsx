import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import Ico from "../giniflow/Ico";
import { fromPaise } from "../billing/format";
import { receptionBillHref } from "../billing/counter/billHref";

const splitText = ({ hospital, pharmacy }) =>
  `Hospital ${fromPaise(hospital)} · Pharmacy ${fromPaise(pharmacy)}`;

const totalOf = ({ hospital, pharmacy }) => hospital + pharmacy;

const figuresOf = (money) => [
  {
    label: "Due",
    amount: totalOf(money.due),
    note: splitText(money.due),
    alert: totalOf(money.due) > 0,
  },
  {
    label: "Of this, on credit",
    amount: totalOf(money.credit),
    note: splitText(money.credit),
  },
  {
    label: "Deposit left",
    amount: totalOf(money.deposit),
    note: `${splitText(money.deposit)}${
      money.deposit.held ? ` · ${fromPaise(money.deposit.held)} held for refund` : ""
    }`,
  },
  {
    label: "Refund to pay back",
    amount: money.refundOwed,
    note: "Hospital bills",
    alert: money.refundOwed > 0,
  },
  {
    label: "Billed after returns",
    amount: money.billed,
    note: `Paid ${fromPaise(money.paid)}${
      money.writtenOff ? ` · Written off ${fromPaise(money.writtenOff)}` : ""
    }`,
  },
];

export default function MoneySummary({ patientId, money }) {
  return (
    <section className="pr-money" aria-label="Money summary">
      <dl className="pr-money__list">
        {figuresOf(money).map(({ label, amount, note, alert }) => (
          <div key={label} className={`pr-money__item${alert ? " is-due" : ""}`}>
            <dt>{label}</dt>
            <dd>
              <strong>{fromPaise(amount)}</strong>
              <span>{note}</span>
            </dd>
          </div>
        ))}
      </dl>
      <Link className="pr-money__link" to={receptionBillHref({ patient: patientId })}>
        Take payment or see deposits on the Bill tab <Ico as={ArrowRight} size={13} />
      </Link>
    </section>
  );
}

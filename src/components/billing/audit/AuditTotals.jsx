import { fromPaise } from "../format";
import NetOfRefunds from "./NetOfRefunds";
import { MONEY_PARTS, percentOf } from "./auditText";

const LEAD = ["total", "discount", "payable", "paid", "due"];
const BILL_PARTS = [
  ...MONEY_PARTS.filter((part) => LEAD.includes(part.key)),
  ...MONEY_PARTS.filter((part) => !LEAD.includes(part.key)),
];

const counted = (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`;

function Cell({ label, value, lead = false, name, children }) {
  return (
    <div className={`audit-total${lead ? " audit-total--lead" : ""}`} data-name={name}>
      <dt>{label}</dt>
      <dd>{value}</dd>
      {children ? <dd className="audit-total__note">{children}</dd> : null}
    </div>
  );
}

function ItemTotals({ totals }) {
  return (
    <>
      <Cell lead label="Gross" value={fromPaise(totals.gross)} />
      <Cell lead label="Discount" value={fromPaise(totals.discount)} />
      <Cell lead label="Tax" value={fromPaise(totals.tax)} />
      <Cell lead label="Payable" name="payable" value={fromPaise(totals.payable)} />
      <Cell lead label="Claim" value={fromPaise(totals.claim)} />
      <Cell label="Items" value={totals.items} />
      <Cell label="Bills" value={totals.bills} />
      <Cell label="Quantity" value={totals.quantity} />
    </>
  );
}

function BillTotals({ totals }) {
  return (
    <>
      {BILL_PARTS.map((part) => {
        const amount = totals[part.field];
        const percent = part.percentOf ? percentOf(amount, totals[part.percentOf]) : null;
        return (
          <Cell
            key={part.key}
            name={part.key}
            lead={LEAD.includes(part.key)}
            label={part.label}
            value={fromPaise(amount)}
          >
            {percent ? `${percent} off` : null}
            {part.count ? counted(totals[part.count], part.noun) : null}
            {part.lessRefunds && totals.refunded > 0 ? (
              <NetOfRefunds net={amount} refunded={totals.refunded} />
            ) : null}
          </Cell>
        );
      })}
      <Cell label="Rows" value={totals.bills}>
        {counted(totals.scribe_bills, "bill")}
      </Cell>
    </>
  );
}

export default function AuditTotals({ view, totals }) {
  return (
    <dl
      className="audit-totals"
      data-view={view}
      aria-label="Totals for these filters"
      data-testid="audit-totals"
    >
      {view === "bills" ? <BillTotals totals={totals} /> : <ItemTotals totals={totals} />}
    </dl>
  );
}

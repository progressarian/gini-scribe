import { fromPaise } from "../../../billing/format";

const ROWS = [
  { key: "actual", label: "Subtotal", always: true },
  { key: "discount", label: "Discount", always: true, sign: "−" },
  { key: "tax", label: "GST" },
  { key: "claim", label: "Claimed" },
  { key: "adjustment", label: "Adjustment" },
  { key: "round_off", label: "Round-off" },
];

export default function EstimateSummary({ priced, updating }) {
  const totals = priced?.totals;
  return (
    <section className="bc-card bc-sum" aria-label="Estimate total" aria-busy={updating}>
      <h3 className="bc-card__heading">Estimate</h3>
      <table className="bc-totals" aria-label="Estimate totals">
        <tbody>
          {ROWS.filter(({ key, always }) => always || totals?.[key]).map(({ key, label, sign }) => (
            <tr key={key} className="bc-t">
              <th scope="row">{label}</th>
              <td>
                {sign && totals?.[key] ? sign : ""}
                {fromPaise(totals?.[key])}
              </td>
            </tr>
          ))}
          <tr className="bc-t bc-t--strong">
            <th scope="row">Total</th>
            <td>{fromPaise(totals?.payable)}</td>
          </tr>
        </tbody>
      </table>
      <p className="bc-hint lab-calc__note" role="status">
        {updating ? "Updating the total…" : "Estimate only — no bill is made."}
      </p>
    </section>
  );
}

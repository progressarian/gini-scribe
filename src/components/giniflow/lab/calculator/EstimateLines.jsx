import { X } from "lucide-react";
import { fromPaise } from "../../../billing/format";

const sumOf = (lines, key) => lines.reduce((sum, line) => sum + line[key], 0);

export default function EstimateLines({ estimate, priced }) {
  if (!estimate.tests.length) {
    return (
      <div className="empty-note">No tests added yet. Add tests from the list to see the cost.</div>
    );
  }
  return (
    <div className="lab-calc__scroll">
      <table className="lab-calc__table" aria-label="Tests in this estimate">
        <thead>
          <tr>
            <th scope="col">Test</th>
            <th scope="col">Qty</th>
            <th scope="col">Price</th>
            <th scope="col">Discount</th>
            <th scope="col">Amount</th>
            <th scope="col">
              <span className="sr-only">Remove</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {estimate.tests.map(({ item, quantity }) => {
            const lines = (priced?.lines ?? []).filter((line) => line.test_id === item.id);
            const money = (key) => (lines.length ? fromPaise(sumOf(lines, key)) : "…");
            const packageName = lines.find((line) => line.package_name)?.package_name;
            return (
              <tr key={item.id}>
                <th scope="row">
                  {item.name}
                  {packageName && packageName !== item.name && (
                    <span className="bc-result__meta">Package price: {packageName}</span>
                  )}
                </th>
                <td>
                  {item.allow_quantity ? (
                    <input
                      type="number"
                      className="bc-qty"
                      aria-label={`${item.name}: quantity`}
                      min={1}
                      max={item.max_quantity ?? undefined}
                      value={quantity}
                      onChange={(e) => {
                        const typed = Math.max(1, Math.floor(Number(e.target.value) || 1));
                        estimate.setQuantity(item.id, Math.min(typed, item.max_quantity ?? 999));
                      }}
                    />
                  ) : (
                    quantity
                  )}
                </td>
                <td>{money("actual")}</td>
                <td>{money("discount")}</td>
                <td>{money("patient_payable")}</td>
                <td>
                  <button
                    type="button"
                    className="lab-calc__remove"
                    aria-label={`Remove ${item.name}`}
                    onClick={() => estimate.removeTest(item.id)}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

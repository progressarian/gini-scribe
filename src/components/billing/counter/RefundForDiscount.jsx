import { useState } from "react";
import { useDiscardBillEdit } from "../../../queries/hooks/useBilling";
import { errorOf, fromPaise } from "../format";

const TAKEN_ABOVE_BILL = "taken_above_bill";

export function takenAbove(error, bill) {
  const data = error?.response?.data;
  return bill.editing && data?.code === TAKEN_ABOVE_BILL ? data : null;
}

export function overPaidFrom(error, bill, { by, discount }) {
  const data = takenAbove(error, bill);
  if (!data) return null;
  const off = bill.totals.payable - data.wanted_payable;
  return {
    collected: data.collected,
    back: data.collected - data.wanted_payable,
    items: [
      {
        ...discount,
        target: "",
        by,
        off,
        value: String(discount.kind === "percent" ? discount.value : off / 100),
      },
    ],
  };
}

export default function RefundForDiscount({
  bill,
  overPaid,
  onBill,
  onRefund,
  onRemove,
  onKeep,
  keepLabel = "Keep editing",
}) {
  const discardEdit = useDiscardBillEdit();
  const [error, setError] = useState(null);
  const { items } = overPaid;
  const several = items.length > 1;
  const back = fromPaise(overPaid.back);
  const about = several ? "about " : "";

  const refund = async () => {
    setError(null);
    try {
      onBill(
        await discardEdit.mutateAsync({
          billId: bill.id,
          visitId: bill.visit_id,
          version: bill.version,
        }),
      );
      onRefund({ billId: bill.id, items });
    } catch (e) {
      setError(errorOf(e, "The edit could not be closed"));
    }
  };

  return (
    <div className="bc-unfinal-banner" role="alert">
      <p>
        The patient has paid <strong>{fromPaise(overPaid.collected)}</strong>. With{" "}
        {several ? "these discounts" : items[0].by} the bill comes to {about}
        <strong>{fromPaise(overPaid.collected - overPaid.back)}</strong>, so {about}
        <strong>{back}</strong> must go back to them.
      </p>
      {onRemove && (
        <ul className="bc-disclist" aria-label="Discounts to give">
          {items.map((item) => (
            <li key={item.target}>
              <span>{item.by}</span>
              <strong>−{fromPaise(item.off)}</strong>
              {item.waiting && (
                <button
                  type="button"
                  className="st-btn st-btn-g"
                  aria-label={`Remove ${item.by}`}
                  disabled={discardEdit.isPending}
                  onClick={() => onRemove(item.target)}
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="bc-head__row">
        <button
          type="button"
          className="st-btn st-btn-grn"
          disabled={discardEdit.isPending}
          onClick={refund}
        >
          {discardEdit.isPending
            ? "Opening…"
            : several
              ? `Give ${items.length} discounts and refund…`
              : "Give discount and refund…"}
        </button>
        <button
          type="button"
          className="st-btn st-btn-g"
          disabled={discardEdit.isPending}
          onClick={onKeep}
        >
          {keepLabel}
        </button>
      </div>
      <p className="bc-hint">
        {onRemove ? "You can discount more items first. " : ""}
        Next you see the exact amount and choose how it goes back: cash, UPI, or the patient&apos;s
        deposit. It is recorded as one credit note, and any other unsaved changes in this edit are
        dropped.
      </p>
      {error && <div className="bc-err">{error}</div>}
    </div>
  );
}

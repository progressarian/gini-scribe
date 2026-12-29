import { useEffect, useState } from "react";
import ConfirmModal from "../../ui/ConfirmModal";
import {
  useDiscountFinalBill,
  usePreviewFinalDiscount,
  useRereadBill,
} from "../../../queries/hooks/useBilling";
import { UPI_MODE } from "../../../../shared/billingVocab.js";
import { errorOf, fromPaise } from "../format";
import ManualDiscountFields, {
  discountDraft,
  discountProblem,
  discountTargetBody,
  packageTarget,
} from "./ManualDiscountFields";
import { CounterSelectField } from "./CounterSelect";

const WHOLE_BILL = "";

const PAYBACK = [
  {
    value: "cash",
    label: "Refund in cash now",
    hint: "Handed back at the counter now",
  },
  {
    value: "upi",
    label: "Refund by UPI now",
    hint: "Send it to the patient's UPI first, then record it here",
  },
  {
    value: "deposit",
    label: "Keep in the patient's deposit",
    hint: "Credit for their next bill, or paid back later",
  },
  { value: "as_paid", label: "Pay back the way they paid", hint: "Paid out later from Refunds" },
];

const DONE_TEXT = {
  cash: (made) => ` — ${fromPaise(made.paid_in_cash)} refunded in cash.`,
  upi: (made) => ` — ${fromPaise(made.paid_now)} refunded by UPI.`,
  deposit: (made) => ` — ${fromPaise(made.kept_as_deposit)} kept in the patient's deposit.`,
  as_paid: (made) => ` — ${fromPaise(made.pay_back)} to pay back (Pay out under Refunds).`,
};

function targetOptions(lines) {
  const packages = new Map();
  for (const line of lines) {
    if (!line.package_item_id) continue;
    const known = packages.get(line.package_item_id) ?? { name: line.package_name, payable: 0 };
    packages.set(line.package_item_id, {
      ...known,
      payable: known.payable + line.patient_payable,
    });
  }
  return [
    ...[...packages].map(([id, { name, payable }]) => ({
      value: packageTarget(id),
      name,
      payable,
    })),
    ...lines.map((line) => ({
      value: line.id,
      name: line.bill_name,
      payable: line.patient_payable,
    })),
  ].filter((option) => option.payable > 0);
}

const discountBody = (bill, { target, value, items }) => ({
  billId: bill.id,
  visitId: bill.visit_id,
  ...(items ? { items: items.map(itemBody) } : oneBody({ target, value })),
});

const itemBody = ({ target, kind, value }) => {
  const { line_id, package_item_id } = discountTargetBody(target);
  return { kind, value, ...(package_item_id ? { package_item_id } : { line_id }) };
};

const oneBody = ({ target, value }) => ({
  kind: value.kind,
  value: value.value.trim(),
  reason: value.reason.trim(),
  ...discountTargetBody(target),
});

export default function FinalBillDiscount({
  bill,
  patient,
  onBill,
  prefill = null,
  onPrefillUsed,
}) {
  const preview = usePreviewFinalDiscount();
  const give = useDiscountFinalBill();
  const reread = useRereadBill();
  const [form, setForm] = useState(null);
  const [checked, setChecked] = useState(null);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [payback, setPayback] = useState("");
  const [reference, setReference] = useState("");

  const check = async (asked) => {
    setError(null);
    setPayback("");
    setReference("");
    try {
      setChecked(await preview.mutateAsync(discountBody(bill, asked)));
    } catch (e) {
      setError(errorOf(e, "That discount could not be worked out"));
    }
  };

  useEffect(() => {
    if (!prefill || prefill.billId !== bill.id) return;
    onPrefillUsed();
    setDone(null);
    const [{ target, kind, value, reason }] = prefill.items;
    const asked =
      prefill.items.length > 1
        ? { items: prefill.items }
        : { target, value: { kind, value, reason } };
    setForm(asked);
    check(asked);
  }, [prefill, bill.id]);

  if (bill.status !== "final" || bill.bill_type !== "invoice" || bill.editing) return null;

  const review = (event) => {
    event.preventDefault();
    check(form);
  };

  const confirm = async () => {
    setError(null);
    try {
      const made = await give.mutateAsync({
        ...discountBody(bill, form),
        ...(payback ? { payback } : {}),
        ...(payback === UPI_MODE && reference.trim() ? { reference: reference.trim() } : {}),
      });
      onBill(await reread.mutateAsync({ billId: bill.id }));
      setDone(
        `Credit note ${made.credit_note_no} made for ${fromPaise(made.amount)}` +
          (made.pay_back > 0
            ? DONE_TEXT[made.payback](made)
            : " — it came off what is still owed."),
      );
      setChecked(null);
      setForm(null);
    } catch (e) {
      setError(errorOf(e, "The discount could not be given"));
    }
  };

  const choiceMissing = Boolean(checked?.pay_back > 0 && !payback);

  const targets = targetOptions(bill.lines);
  const target = form?.target
    ? targets.find((option) => option.value === form.target)?.name
    : "the whole bill";

  return (
    <div className="bc-mdisc__bill" role="group" aria-label="Discount on this final bill">
      {done && (
        <div className="bc-note" role="status">
          {done}
        </div>
      )}
      {!form ? (
        <button
          type="button"
          className="st-btn st-btn-g"
          onClick={() => {
            setError(null);
            setDone(null);
            setForm({ target: WHOLE_BILL, value: discountDraft(null) });
          }}
        >
          + Discount on this final bill
        </button>
      ) : (
        <form className="bc-mdisc__form" onSubmit={review}>
          <p className="bc-hint">
            The bill is final, so this makes a discount credit note. A % sets the total discount as
            a share of the full bill — what was already given is taken off. If the patient has
            already paid, you choose how the difference goes back: in cash, by UPI, into their
            deposit, or the way they paid.
          </p>
          {form.items ? (
            <ul className="bc-disclist" aria-label="Discounts to give">
              {form.items.map((item) => (
                <li key={item.target}>
                  <span>{item.by}</span>
                </li>
              ))}
            </ul>
          ) : (
            <>
              <CounterSelectField
                label="Applies to"
                value={form.target}
                options={[
                  { value: WHOLE_BILL, label: "Whole bill" },
                  ...targets.map((option) => ({
                    value: option.value,
                    label: `${option.name} · ${fromPaise(option.payable)}`,
                  })),
                ]}
                onChange={(next) => setForm({ ...form, target: next })}
              />
              <ManualDiscountFields
                id="bc-final-discount"
                value={form.value}
                onChange={(value) => setForm({ ...form, value })}
              />
            </>
          )}
          <div className="bc-head__row">
            <button
              type="submit"
              className="st-btn st-btn-grn"
              disabled={Boolean(!form.items && discountProblem(form.value)) || preview.isPending}
            >
              {preview.isPending ? "Checking…" : "Review discount"}
            </button>
            <button type="button" className="st-btn st-btn-g" onClick={() => setForm(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {error && !checked && <div className="bc-err">{error}</div>}

      <ConfirmModal
        open={Boolean(checked)}
        title={form?.items ? "Give these discounts?" : "Give this discount?"}
        variant="brand"
        confirmLabel={give.isPending ? "Giving discount…" : "Give discount"}
        busy={give.isPending}
        confirmDisabled={choiceMissing}
        error={error}
        message={
          checked && (
            <div className="bc-cc">
              <dl className="bc-cc__who">
                <div>
                  <dt>Patient</dt>
                  <dd>
                    {patient?.name || "—"}
                    {patient?.fileNo ? ` · ${patient.fileNo}` : ""}
                  </dd>
                </div>
                <div>
                  <dt>Bill</dt>
                  <dd>{bill.bill_no}</dd>
                </div>
                <div>
                  <dt>On</dt>
                  <dd>{form?.items ? `${form.items.length} items` : target}</dd>
                </div>
              </dl>
              <dl className="bc-cc__money" aria-label="Discount worked out">
                {form?.items?.map((item, index) => (
                  <div key={item.target}>
                    <dt>{item.by}</dt>
                    <dd>{fromPaise(checked.items[index].amount)}</dd>
                  </div>
                ))}
                {form?.value?.kind === "percent" && (
                  <>
                    <div>
                      <dt>Full amount</dt>
                      <dd>{fromPaise(checked.gross)}</dd>
                    </div>
                    <div>
                      <dt>{form.value.value}% of it</dt>
                      <dd>{fromPaise(checked.amount + checked.already_given)}</dd>
                    </div>
                    <div>
                      <dt>Already given</dt>
                      <dd>−{fromPaise(checked.already_given)}</dd>
                    </div>
                  </>
                )}
                <div className="bc-cc__total">
                  <dt>Discount now</dt>
                  <dd>{fromPaise(checked.amount)}</dd>
                </div>
                <div>
                  <dt>Comes off what is owed</dt>
                  <dd>{fromPaise(checked.off_balance)}</dd>
                </div>
                <div className="bc-cc__total">
                  <dt>To pay back</dt>
                  <dd>{fromPaise(checked.pay_back)}</dd>
                </div>
              </dl>
              {checked.pay_back > 0 && (
                <fieldset className="bc-cc__choices">
                  <legend className="bc-field__lbl">
                    How {fromPaise(checked.pay_back)} goes back to the patient
                  </legend>
                  {PAYBACK.map((option) => (
                    <label key={option.value} className="bc-cc__choice">
                      <input
                        type="radio"
                        name="bc-final-payback"
                        value={option.value}
                        checked={payback === option.value}
                        onChange={() => setPayback(option.value)}
                      />
                      <span>
                        <strong>{option.label}</strong>
                        <small>{option.hint}</small>
                      </span>
                    </label>
                  ))}
                  {payback === UPI_MODE && (
                    <label className="bc-field">
                      <span className="bc-field__lbl">UPI transaction ID (optional)</span>
                      <input
                        className="bc-field__in"
                        maxLength={60}
                        value={reference}
                        onChange={(e) => setReference(e.target.value)}
                      />
                    </label>
                  )}
                  {choiceMissing && (
                    <p className="bc-hint" role="status">
                      Choose how the money goes back.
                    </p>
                  )}
                </fieldset>
              )}
              <p className="bc-cc__warn">
                A discount credit note will be made. It can't be undone; to reverse it, bill the
                amount again.
              </p>
            </div>
          )
        }
        onConfirm={confirm}
        onCancel={() => {
          if (!give.isPending) setChecked(null);
        }}
      />
    </div>
  );
}

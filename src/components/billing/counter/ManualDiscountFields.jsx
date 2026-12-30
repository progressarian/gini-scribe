import { moneyTyped } from "../format";
import { CounterSelectField } from "./CounterSelect";

const DISCOUNT_KINDS = [
  { value: "percent", label: "% off" },
  { value: "flat", label: "₹ off" },
];

export const EMPTY_DISCOUNT = { kind: "percent", value: "", reason: "" };

const PACKAGE_TARGET = "package:";

export const packageTarget = (packageItemId) => `${PACKAGE_TARGET}${packageItemId}`;

export const discountTargetBody = (target) =>
  target.startsWith(PACKAGE_TARGET)
    ? { package_item_id: Number(target.slice(PACKAGE_TARGET.length)) }
    : { line_id: target || null };

export const discountDraft = (current) =>
  current
    ? { kind: current.kind, value: String(current.value), reason: current.reason || "" }
    : EMPTY_DISCOUNT;

export const discountText = (discount) =>
  discount.kind === "percent" ? `${discount.value}%` : `₹${discount.value.toLocaleString("en-IN")}`;

export function discountNote(discount) {
  if (!discount) return null;
  return [
    `${discountText(discount)} off`,
    discount.by_name && `by ${discount.by_name}`,
    discount.reason,
  ]
    .filter(Boolean)
    .join(" · ");
}

export const discountProblem = ({ kind, value }, { allowZero = false } = {}) => {
  const number = Number(value);
  if (!value.trim()) return "Enter the discount";
  if (allowZero && number === 0) return null;
  if (!(number > 0)) return allowZero ? "Enter 0 or more" : "The discount must be more than 0";
  if (kind === "percent" && number > 100) return "A percent discount can't be more than 100%";
  return null;
};

export default function ManualDiscountFields({ id, value, onChange, withReason = true }) {
  const set = (key) => (e) =>
    onChange({
      ...value,
      [key]: key === "value" ? moneyTyped(e.target.value) : e.target.value,
    });
  return (
    <div className="bc-mdisc">
      <div className="bc-mdisc__row">
        <CounterSelectField
          label="Type"
          className="bc-mdisc__kind"
          value={value.kind}
          options={DISCOUNT_KINDS}
          onChange={(kind) => onChange({ ...value, kind })}
        />
        <label className="bc-field bc-mdisc__value">
          <span className="bc-field__lbl">
            {value.kind === "percent" ? "Discount %" : "Discount ₹"}
          </span>
          <input
            id={id}
            className="bc-field__in"
            inputMode="decimal"
            value={value.value}
            onChange={set("value")}
          />
        </label>
      </div>
      {withReason && (
        <label className="bc-field">
          <span className="bc-field__lbl">Reason (optional)</span>
          <input
            className="bc-field__in"
            value={value.reason}
            maxLength={1000}
            onChange={set("reason")}
          />
        </label>
      )}
    </div>
  );
}

import {
  DEPOSIT_MODE,
  HEALTHRAY_MODE,
  NEFT_LABEL,
  NEFT_MODE,
  ORDER_STATE,
  PREPAID_LABEL,
  PREPAID_MODE,
  UPI_MODE,
  upiAppText,
} from "../../../../shared/billingVocab.js";
import { formatDate } from "../../../../shared/dateFormat.js";

export const ORDER_STATE_LABEL = {
  [ORDER_STATE.CLAIM_AT_RECEPTION]: "Claim at reception",
  [ORDER_STATE.PAID_AT_RECEPTION]: "Paid at reception",
};

export const ORDER_STATE_NOTE = {
  [ORDER_STATE.CLAIM_AT_RECEPTION]:
    "has its own insurance claim at reception, so this bill can't take money for it",
  [ORDER_STATE.PAID_AT_RECEPTION]:
    "was already paid at reception, so this bill can't take money for it",
};

export const orderStateText = (state) => ORDER_STATE_LABEL[state] ?? null;

const CLAIM_STATE_WORD = { submitted: "Claim submitted", approved: "Claim approved" };

export const claimText = (claim, money) =>
  `${CLAIM_STATE_WORD[claim.state] ?? "Claim"} ${money(claim.amount)}${claim.insurer ? ` · ${claim.insurer}` : ""}`;

export const PAYMENT_RULE_LABEL = {
  full: "Patient pays in full",
  amount: "Patient pays a fixed amount",
  percent: "Patient pays a percent",
  nothing: "Patient pays nothing",
};

export const paymentRuleText = (rule) => PAYMENT_RULE_LABEL[rule] ?? rule ?? "Patient pays in full";

export const BILL_STATUS_LABEL = { draft: "Draft", final: "Final", cancelled: "Cancelled" };

export const billStatusText = (status) => BILL_STATUS_LABEL[status] ?? status;

export const REQUEST_KIND_LABEL = {
  new_item: "New item",
  repeat_item: "Bill again",
  refund: "Refund",
};

export const requestKindText = (kind) => REQUEST_KIND_LABEL[kind] ?? kind;

export const REQUEST_STATUS_LABEL = {
  pending: "Waiting for an admin",
  approved: "Approved",
  rejected: "Rejected",
  used: "Used",
};

export const requestStatusText = (status) => REQUEST_STATUS_LABEL[status] ?? status;

export const PAYMENT_MODE_LABEL = { cash: "Cash", card: "Card", upi: "UPI" };

export const TAKE_MODE_LABEL = PAYMENT_MODE_LABEL;

export const SHIFT_MODE_LABEL = { ...TAKE_MODE_LABEL, [NEFT_MODE]: NEFT_LABEL };

export const PAY_LATER_MODE = "pay_later";

export const PAY_LATER_LABEL = "Pay later";

export const needsUpiApp = (mode) => mode === UPI_MODE;

export const HEALTHRAY_LABEL = "Paid in HealthRay";

export const PAID_MODE_LABEL = {
  ...SHIFT_MODE_LABEL,
  [HEALTHRAY_MODE]: HEALTHRAY_LABEL,
  [DEPOSIT_MODE]: "Paid from deposit",
  [PREPAID_MODE]: PREPAID_LABEL,
};

export const paymentModeText = (mode) => PAID_MODE_LABEL[mode] ?? mode ?? "";

export const takenModeText = (mode, upiApp) =>
  [TAKE_MODE_LABEL[mode] ?? paymentModeText(mode), upiAppText(upiApp)].filter(Boolean).join(" · ");

const PAY_OUT_LABEL = {
  [HEALTHRAY_MODE]: "Refunded in HealthRay",
  [DEPOSIT_MODE]: "Kept as deposit",
};

export const payOutText = (mode) => PAY_OUT_LABEL[mode] ?? `${paymentModeText(mode)} refund`;

export const REFUND_MODE_LABEL = {
  as_paid: "Back the way it was paid",
  ...TAKE_MODE_LABEL,
  [HEALTHRAY_MODE]: "Refunded in HealthRay",
  [DEPOSIT_MODE]: "Keep as deposit for the patient",
};

export const refundModeText = (mode) => REFUND_MODE_LABEL[mode] ?? mode ?? "";

const MODE_WORD = { cash: "cash", card: "card", upi: "UPI", [NEFT_MODE]: "NEFT / cheque" };

const legText = (leg, money) => {
  if (leg.mode === HEALTHRAY_MODE) return `${money(leg.amount)} in HealthRay`;
  if (leg.mode === DEPOSIT_MODE) return `${money(leg.amount)} back into the deposit`;
  return `${money(leg.amount)} by ${MODE_WORD[leg.mode] ?? leg.mode}`;
};

export const refundLegsText = (legs, money) =>
  (legs || []).map((leg) => legText(leg, money)).join(", ");

const PAID_BACK_TEXT = {
  [HEALTHRAY_MODE]: "refunded in HealthRay",
  [DEPOSIT_MODE]: "kept in the patient's deposit",
  [PREPAID_MODE]: "refunded outside the counter",
};

export const paidBackText = ({ mode, amount }, money) =>
  `${money(amount)} ${PAID_BACK_TEXT[mode] ?? `paid back by ${MODE_WORD[mode] ?? mode}`}`;

export const creditOutcomeText = ({ totals, refund }, money) =>
  [
    `Bill reduced by ${money(totals.payable)}`,
    ...refund.paid.map((leg) => paidBackText(leg, money)),
    refund.due > 0 && `${money(refund.due)} still to pay back`,
  ]
    .filter(Boolean)
    .join(" · ");

const revertedDiscountText = ({ items, credited, paid_back: paidBack }, money) =>
  [
    `The ${money(credited)} discount on ${items.join(", ")} was cancelled, so ${money(credited)} is on the bill again.`,
    paidBack
      ? `The ${money(paidBack)} paid back for it is counted as back with the hospital.`
      : "No money had been paid back for it.",
  ].join(" ");

export const revertedText = (note, money) => {
  if (note.credit_kind === "discount") return revertedDiscountText(note, money);
  const { items, credited, paid_back: paidBack, paid } = note;
  const what = items.join(", ");
  const before = paidBack
    ? `${what} had been refunded: ${paid.map((leg) => paidBackText(leg, money)).join(", ") || `${money(paidBack)} paid back`}.`
    : `A refund of ${money(credited)} for ${what} had been approved, but no money was paid back.`;
  const now = paidBack
    ? `The ${money(paidBack)} is counted as back with the hospital.`
    : "Nothing was owed back any more.";
  return `${before} That refund was then cancelled, so ${what} is on the bill again at ${money(credited)}. ${now} Nothing was added to the patient's deposit.`;
};

export const CLAIM_BADGE = { pending: "CGHS pending", cleared: "CGHS cleared" };

export const claimBadgeText = (status, clearedOn = null) =>
  status === "cleared" && clearedOn
    ? `Cleared on ${formatDate(clearedOn)}`
    : (CLAIM_BADGE[status] ?? null);

export const dueAgeText = (days) => {
  const age = Number(days || 0);
  if (age <= 0) return "Today";
  return age === 1 ? "1 day" : `${age} days`;
};

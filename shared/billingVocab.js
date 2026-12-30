export const INT_MAX = 2147483647;
export const MONEY_MAX = 9999999999.99;
export const DEPOSIT_MAX = 500000;
export const YES_NO = ["yes", "no"];
export const ITEM_KINDS = ["consultation", "test", "procedure", "medicine", "other"];

export const PRICE_LIST_SAVE_MAX = 100;
export const CONSULTATION_DEFAULT_GROUP = { code: "OPD", name: "Out-patient Consultation" };
export const CONSULTATION_DEFAULT_SUBGROUP = { code: "OPD-CONS", name: "Consultation" };
export const DISCOUNT_KINDS = ["percent", "flat", "fixed_price"];
export const PATIENT_PAYS = ["full", "amount", "percent", "nothing"];
export const REMAINDERS = ["claim", "adjustment"];
export const DISCOUNT_METHODS = ["auto", "code"];
export const HOME_COLLECTION_CODE = "HMCOL10";
export const PATHOLOGY_GROUP_CODE = "LAB";
export const CATEGORY_RULE_MODES = ["suggest", "auto"];
export const FOLLOW_UP_WITHIN_DAYS = 3;
export const RECENT_FOLLOW_UP = "Follow Up (3 days)";
export const FOLLOW_UP_WINDOW_MAX_DAYS = 90;
export const followUpWindowLabel = (days) => `Follow Up · within ${days} days`;
export const VISIT_TYPES = ["New", "Follow Up", "Investigation"];
export const CONSULTATION_VISIT_TYPES = ["New", "Follow Up"];
export const CONSULTATION_ITEM_VISIT_TYPES = CONSULTATION_VISIT_TYPES;
export const GENDERS = ["Male", "Female", "Other"];
export const BILLING_ROLES = ["reception", "reception_admin", "admin"];
export const RESERVED_CATEGORY_CODES = ["general"];
export const STACKING_MODES = ["best_only", "per_rule"];
export const BILL_SERIES = ["MAIN", "RCPT", "CN"];
export const REFUND_MODES = ["as_paid", "cash", "card", "upi", "deposit"];
export const AS_PAID = "as_paid";
export const HEALTHRAY_MODE = "healthray";
export const DEPOSIT_MODE = "deposit";
export const PREPAID_MODE = "prepaid";
export const PREPAID_LABEL = "Paid earlier / online";
export const UPI_MODE = "upi";
export const PAYBACK_NOW_MODES = ["cash", UPI_MODE];
export const PAYBACK_MODES = [AS_PAID, ...PAYBACK_NOW_MODES, DEPOSIT_MODE];
export const NEFT_MODE = "neft";
export const NEFT_LABEL = "NEFT / Cheque";
export const COLLECTIONS_PAGE_SIZE = 50;
export const COLLECTION_KINDS = [
  "cash",
  "card",
  "upi",
  "neft",
  "due",
  "pay_later",
  "refund",
  "deposit",
  "pharmacy",
  "voided",
];
export const DEPOSITS_LABEL = "Deposits";
export const DEPOSITS_HINT =
  "Hospital deposits only. Deposits taken are already in net collected. Bills paid from a deposit are not new money. Refunds kept as deposit stay with the hospital, so they are not taken off net.";
export const FROM_DEPOSIT_HINT =
  "Hospital and pharmacy bills paid from a deposit. This is not new money, so it is not in net.";
export const PAY_LATER_CREDIT_LABEL = "Pay later credit";
export const PAY_LATER_RECEIVED_LABEL = "Pay later received";
export const PAY_LATER_CREDIT_HINT =
  "Credit still open now on bills finalised as pay later, by bill date. Not due and not counted as collected.";
export const DUE_LABEL = "Due";
export const DUE_HINT =
  "Unpaid now on bills that are not finalised yet, by bill date. Pay later bills are not counted here.";
export const PAY_LATER_RECEIVED_HINT =
  "Money taken later on pay later bills. Already counted in cash, card, UPI and the total collected.";
export const UPI_APP_LABEL = {
  bharatpe: "BharatPe (QR)",
  phonepe: "PhonePe",
  gpay: "Google Pay",
  paytm: "Paytm",
  bhim: "BHIM",
  amazonpay: "Amazon Pay",
  cred: "CRED",
  icici: "ICICI Bank",
  bank: "Other bank app (UPI)",
  other: "Other UPI",
};
export const UPI_APPS = Object.keys(UPI_APP_LABEL);
export const DEFAULT_UPI_APP = "icici";
export const UPI_MONEY_COLUMNS = UPI_APPS.map((app) => ({
  key: `upi_${app}`,
  label: app === "bharatpe" ? "BharatPe (QR Code)" : UPI_APP_LABEL[app],
}));
export const UPI_MONEY_KEYS = UPI_MONEY_COLUMNS.map((column) => column.key);
export const UPI_APP_UNKNOWN = "UPI (app not recorded)";
export const MONEY_COLUMNS = [
  { key: "cash", label: "Cash" },
  { key: "card", label: "Swipe" },
  ...UPI_MONEY_COLUMNS,
  { key: "upi_unknown", label: UPI_APP_UNKNOWN },
  { key: "neft", label: "NEFT / CHEQUE" },
  { key: HEALTHRAY_MODE, label: "Paid in HealthRay (mode not recorded)" },
  { key: PREPAID_MODE, label: PREPAID_LABEL },
];

export function upiAppText(app) {
  return UPI_APP_LABEL[app] ?? null;
}
export const ORDER_STATE = {
  CLAIM_AT_RECEPTION: "claim_at_reception",
  PAID_AT_RECEPTION: "paid_at_reception",
};
export const COUNTER_BILL_STATE = {
  NONE: "none",
  DRAFT: "draft",
  DUE: "due",
  PAID: "paid",
  PAID_DRAFT: "paid_draft",
  CLAIM_PENDING: "claim_pending",
  CLAIM_CLEARED: "claim_cleared",
};
export const DUE_AGES = [
  { key: "0-7", label: "0–7 days", min: 0, max: 7 },
  { key: "8-30", label: "8–30 days", min: 8, max: 30 },
  { key: "31-90", label: "31–90 days", min: 31, max: 90 },
  { key: "90+", label: "Over 90 days", min: 91, max: null },
];
export const DUE_SORTS = [
  { key: "oldest", label: "Oldest first" },
  { key: "largest", label: "Largest due first" },
];
export const DUES_PAGE_SIZE = 50;
export const DUES_PAGE_SIZE_MAX = 200;
export const MEMBERSHIP_CARD_STATUSES = [
  { key: "active", label: "Active" },
  { key: "exhausted", label: "Used up" },
  { key: "cancelled", label: "Cancelled" },
];
export const MEMBERSHIP_APPOINTMENT_FILTERS = [
  { key: "pending", label: "Has a pending appointment" },
  { key: "none", label: "No pending appointment" },
];
export const MEMBERSHIP_SORTS = [
  { key: "next_appointment", label: "Next appointment first" },
  { key: "newest", label: "Newest card first" },
  { key: "fewest_left", label: "Fewest consultations left" },
  { key: "name", label: "Member name A–Z" },
];
export const MEMBERSHIP_CLOSED_APPOINTMENT_STATUSES = ["completed", "seen", "cancelled", "no_show"];
export const MEMBERSHIP_ATTENDED_APPOINTMENT_STATUSES = ["completed", "seen"];
export const APPOINTMENT_STATUS_LABELS = {
  scheduled: "Scheduled",
  lead: "Lead",
  checkedin: "Checked in",
  in_visit: "In visit",
  "in-progress": "In progress",
};
export const MEMBERSHIP_PAGE_SIZE = 50;
export const MEMBERSHIP_PAGE_SIZE_MAX = 200;
export const CONSULTANT_FEES_PAGE_SIZE = 25;
export const CONSULTANT_FEES_PAGE_SIZE_MAX = 100;

export function financialYearOf(date) {
  const [year, month] = date.split("-").map(Number);
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}
export const YEAR_CODED_SERIES = ["MAIN", "RCPT"];
export const FIXED_SERIES_PREFIX = { RCPT: "DEP" };
export const OPD_SETTINGS_SERIES = ["MAIN"];
export const financialYearCode = (fy) => `${fy.slice(2, 4)}${fy.slice(5, 7)}`;
export const isYearCoded = (series) => YEAR_CODED_SERIES.includes(series);
export const cleanYearCodedPrefix = (prefix) => prefix.replace(/[/-]+$/, "");
export function seriesNumber({ series, fy, prefix, number_width: width }, number) {
  const digits = String(number).padStart(width, "0");
  if (!isYearCoded(series)) return `${prefix}${digits}`;
  const head = cleanYearCodedPrefix(FIXED_SERIES_PREFIX[series] ?? prefix ?? "");
  return `${head ? `${head}/` : ""}${financialYearCode(fy)}-${digits}`;
}
export const BILL_DEPARTMENT = "OPD";
export const BILL_DOCUMENT_TITLES = {
  invoice: `${BILL_DEPARTMENT} BILL`,
  tax_invoice: "TAX INVOICE",
  credit_note: "CREDIT NOTE",
  receipt: "PAYMENT RECEIPT",
  refund_receipt: "REFUND RECEIPT",
};

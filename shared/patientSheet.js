import { MONEY_COLUMNS } from "./billingVocab.js";
import { SHEET_MONEY } from "./billingDashboardText.js";

export const SHEET_GROUPS = {
  patient: "Patient",
  visit: "Visit",
  charges: "Charges",
  tests: "Tests",
  discounts: "Discounts",
  net: "After discount",
  payments: "Payments",
  pharmacy: "Pharmacy",
  checks: "Checks",
};

export const CHARGE_HEADS = [
  { key: "consultation", label: "Consultation" },
  { key: "bhansali_fee", label: "Additional fees Dr. Bhansali" },
  { key: "blood_tests", label: "Blood tests" },
  { key: "x_ray", label: "X-Ray" },
  { key: "abi", label: "ABI" },
  { key: "vpt", label: "VPT" },
  { key: "fundus", label: "Fundus" },
  { key: "ecg", label: "ECG" },
  { key: "echo", label: "ECHO" },
  { key: "combined", label: "Combined machine tests", optional: true },
  { key: "misc", label: "Miscellaneous" },
];

export const STATUS_TESTS = CHARGE_HEADS.filter((head) =>
  ["abi", "vpt", "fundus", "ecg"].includes(head.key),
);

const text = (group, key, label, extra) => ({ group, key, label, type: "text", ...extra });
const money = (group, key, label, extra) => ({ group, key, label, type: "money", ...extra });

const COLUMNS = [
  text("patient", "bill_no", "Bill No.", { width: 22 }),
  text("patient", "bill_date", "Date", { type: "date", width: 13 }),
  text("patient", "file_no", "File No"),
  text("patient", "patient_name", "Patient Name", { width: 28 }),
  text("patient", "visit_type", "Type (New / Follow Up)"),
  text("patient", "doctor", "Doctor", { width: 24 }),
  text("patient", "category", "Category", { width: 20 }),
  text("patient", "condition", "Condition", { width: 24 }),
  text("patient", "care_team", "Care Team", { width: 20 }),
  text("visit", "check_in", "Check-in Time"),
  text("visit", "check_out", "Check-out Time"),
  text("visit", "month", "Month"),
  ...CHARGE_HEADS.map((head) =>
    money("charges", `charge_${head.key}`, `${head.label} charges`, { optional: head.optional }),
  ),
  money("charges", "charge_total", "Total Charges", { strong: true }),
  text("tests", "x_ray_type", "Type of X-Ray", { width: 30 }),
  { group: "tests", key: "x_ray_count", label: "Number of X-Rays", type: "number", summed: true },
  ...STATUS_TESTS.map((test) => text("tests", `status_${test.key}`, `${test.label} status`)),
  ...CHARGE_HEADS.map((head) =>
    money("discounts", `discount_${head.key}`, `Discount on ${head.label}`, {
      optional: head.optional,
    }),
  ),
  money("discounts", "discount_total", "Overall Discount", { strong: true }),
  text("discounts", "discount_codes", "Discount code"),
  ...CHARGE_HEADS.map((head) =>
    money("net", `net_${head.key}`, `${head.label} after discount`, { optional: head.optional }),
  ),
  ...MONEY_COLUMNS.map((column) =>
    money("payments", `pay_${column.key}`, column.label, {
      optional: !SHEET_MONEY.includes(column.key),
    }),
  ),
  money("payments", "pay_deposit", "Paid from deposit", { optional: true }),
  money("payments", "received", "Total Payment Received", { strong: true }),
  money("payments", "pending", "Pending Payment", { strong: true }),
  money("payments", "net_revenue", "Net Revenue", { strong: true }),
  money("pharmacy", "pharmacy_charges", "Pharmacy Charges", { pharmacy: true }),
  text("pharmacy", "pharmacy_invoice", "Pharmacy Invoice No.", { pharmacy: true, width: 22 }),
  text("checks", "misc_detail", "Miscellaneous detail", { width: 34 }),
  money("checks", "tax", "Tax", { optional: true }),
  money("checks", "round_off", "Round off", { optional: true }),
  money("checks", "claim", "To be claimed", { optional: true }),
  text("checks", "check", "Check"),
];

export const isSummed = (column) => column.type === "money" || Boolean(column.summed);

export const sheetColumns = (used = [], { pharmacy = false } = {}) =>
  COLUMNS.filter((column) => {
    if (column.pharmacy) return pharmacy;
    return !column.optional || used.includes(column.key);
  });

export const OPTIONAL_KEYS = COLUMNS.filter((column) => column.optional).map((c) => c.key);

export const balanceOf = (cells) =>
  cells.charge_total -
  cells.discount_total +
  cells.tax +
  cells.round_off -
  cells.claim -
  cells.net_revenue;

const X_RAY_NAME = /x[\s-]*ray/i;
const X_RAY_VIEW = /\b(ap|pa|lat|lateral|obliq(ue)?|oblig)\b/i;
const OTHER_IMAGING = /\b(usg|ultrasound|mri|n?ce?ct|ct|dopp?l[ae]r|dexa|mammogra\w*|scan)\b/i;
const RADIOLOGY = /radiolog|x[\s-]*ray/i;
const LABORATORY = /patholog|laborator|\blab\b/i;
const BHANSALI_FEE = /bhansali.*additional|additional.*bhansali/i;

const isXRay = (line, machines) => {
  if (machines.includes("x_ray") || X_RAY_NAME.test(line.name)) return true;
  return (
    RADIOLOGY.test(line.group_name ?? "") &&
    X_RAY_VIEW.test(line.name) &&
    !OTHER_IMAGING.test(line.name)
  );
};

const MACHINE_HEADS = ["abi", "vpt", "fundus", "ecg", "echo"];

export function headOfLine(line, machines) {
  if (BHANSALI_FEE.test(line.name)) return "bhansali_fee";
  if (line.kind === "consultation") return "consultation";
  const heads = machines.filter((id) => MACHINE_HEADS.includes(id));
  if (heads.length > 1) return "combined";
  if (heads.length === 1) return heads[0];
  if (isXRay(line, machines)) return "x_ray";
  if (machines.length || RADIOLOGY.test(line.group_name ?? "")) return "misc";
  if (line.kind === "test" || LABORATORY.test(line.group_name ?? "")) return "blood_tests";
  return "misc";
}

export const SHEET_VISIT_TYPES = [
  { value: "new", label: "New" },
  { value: "follow_up", label: "Follow Up" },
];

export const filterValues = (value) => [
  ...new Set(
    [value ?? []]
      .flat()
      .flatMap((entry) => String(entry).split(","))
      .map((entry) => entry.trim())
      .filter(Boolean),
  ),
];

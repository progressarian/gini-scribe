import {
  YES_NO,
  ITEM_KINDS,
  DISCOUNT_KINDS,
  PATIENT_PAYS,
  REMAINDERS,
  DISCOUNT_METHODS,
  CATEGORY_RULE_MODES,
  VISIT_TYPES,
  CONSULTATION_VISIT_TYPES,
  GENDERS,
  BILLING_ROLES,
  RESERVED_CATEGORY_CODES,
  INT_MAX,
  MONEY_MAX,
} from "../../../shared/billingVocab.js";

export {
  YES_NO,
  ITEM_KINDS,
  DISCOUNT_KINDS,
  PATIENT_PAYS,
  REMAINDERS,
  DISCOUNT_METHODS,
  CATEGORY_RULE_MODES,
  VISIT_TYPES,
  CONSULTATION_VISIT_TYPES,
  GENDERS,
  BILLING_ROLES,
  RESERVED_CATEGORY_CODES,
};

export const TODAY_ON_CREATE = "today_on_create";

export const blank = (value, text) => ({ value, text });

const NONE = blank(null, "nothing (left empty)");
const NO_LIMIT = blank(null, "no limit");
const NO_END = blank(null, "no end date");
const ANY = blank(null, "any");
const ALL = blank(null, "all");
const ACTIVE = blank(true, "yes");
const NO = blank(false, "no");
const PRIORITY = blank(100, "100");
const START_TODAY = blank(
  TODAY_ON_CREATE,
  "the upload day when the row is first created; later uploads keep the start date it already has",
);

const exampleOf = (example) => (example === "" || example == null ? "(blank)" : example);

const column = (type, name, meaning, example, extra = {}) => {
  const def = { name, type, meaning, example: exampleOf(example), ...extra };
  if (def.required) delete def.blank;
  else if (!def.blank) def.blank = NONE;
  return def;
};
const MONEY_COLUMNS = ["base_price", "rate", "fee", "patient_value", "value", "max_discount"];
const SIGNED_COLUMNS = ["sort_order"];
const COMMA_LISTS = {
  visit_types: VISIT_TYPES,
  allowed_roles: BILLING_ROLES,
  groups: null,
  subgroups: null,
  items: null,
  doctors: null,
  categories: null,
};

const isCodeColumn = (name) => name === "code" || name.endsWith("_code");
const TEXT_LIMITS = { unit: 30 };

const text = (name, meaning, example, extra) =>
  column("text", name, meaning, example, {
    maxLength: isCodeColumn(name) ? 40 : (TEXT_LIMITS[name] ?? 200),
    ...(isCodeColumn(name) ? { code: true } : {}),
    ...(Object.hasOwn(COMMA_LISTS, name)
      ? { multi: true, ...(COMMA_LISTS[name] ? { choices: COMMA_LISTS[name] } : {}) }
      : {}),
    ...extra,
  });
const number = (name, meaning, example, extra) =>
  column("number", name, meaning, example, {
    numberKind: MONEY_COLUMNS.includes(name) ? "money" : "whole",
    min: SIGNED_COLUMNS.includes(name) ? -INT_MAX : 0,
    ...extra,
  });
const date = (name, meaning, example, extra) => column("date", name, meaning, example, extra);
const list = (name, values, meaning, example, extra = {}) =>
  column("list", name, meaning, example, { values, ...extra });
const yesNo = (name, meaning, example, extra = {}) =>
  list(name, YES_NO, meaning, example, { blank: NO, ...extra, type: "boolean" });

const active = () =>
  yesNo("active", "yes = in use. no = retired (kept for old bills).", "yes", { blank: ACTIVE });

export const IMPORT_SHEETS = [
  {
    name: "Groups",
    key: ["group_code"],
    purpose: "Top-level revenue heads used in reports (OPD, Lab, Machine, ECHO, X-ray).",
    columns: [
      text("group_code", "Short unique code for the group. No spaces.", "LAB", {
        required: true,
      }),
      text("name", "Name shown on screens and reports.", "Lab", { required: true }),
      number("sort_order", "Order on screens; smaller numbers come first.", 20, {
        blank: blank(0, "0"),
      }),
      active(),
    ],
  },
  {
    name: "Subgroups",
    key: ["subgroup_code"],
    purpose: "The second level inside a group (e.g. Lab › Biochemistry).",
    columns: [
      text("subgroup_code", "Short unique code for the subgroup. No spaces.", "LAB_BIOCHEM", {
        required: true,
      }),
      text(
        "group_code",
        "The group it belongs to: a group_code from the Groups sheet or already in Scribe.",
        "LAB",
        { required: true },
      ),
      text("name", "Name shown on screens and reports.", "Biochemistry", { required: true }),
      number("sort_order", "Order inside the group; smaller numbers come first.", 10, {
        blank: blank(0, "0"),
      }),
      active(),
    ],
  },
  {
    name: "Items",
    key: ["item_code"],
    purpose:
      "Every billable thing with its General (normal) price: one row per consultation per doctor per visit type, one row per test.",
    columns: [
      text("item_code", "Unique code for this item. No spaces.", "LAB-HBA1C", { required: true }),
      text("name", "Name printed on the bill for General patients.", "HbA1c", {
        required: true,
      }),
      text(
        "subgroup_code",
        "The subgroup it belongs to: a subgroup_code from the Subgroups sheet or already in Scribe.",
        "LAB_BIOCHEM",
        { required: true },
      ),
      number("base_price", "General price in rupees. Plain number: no ₹ sign, no commas.", 500, {
        required: true,
      }),
      text("unit", "How it is counted.", "each", { blank: blank("each", "each") }),
      yesNo(
        "allow_quantity",
        "yes = the desk may bill more than 1 on one line (e.g. dressings).",
        "no",
      ),
      number("max_quantity", "Highest quantity allowed when allow_quantity is yes.", 5, {
        blank: NO_LIMIT,
      }),
      text("tax_code", "Leave blank. GST is switched off.", "", {
        blank: blank(null, "no tax (exempt)"),
      }),
      list(
        "kind",
        ITEM_KINDS,
        "consultation = a doctor's fee; test = a lab, machine, ECHO or X-ray test; procedure, medicine or other for anything else.",
        "test",
        { required: true },
      ),
      text(
        "doctor",
        "Consultation items only: the doctor's name exactly as in Scribe, or the doctor's id if two doctors share a name. Leave it blank on one consultation item per visit type to make the hospital's default fee, used for any doctor who has no fee of their own.",
        "[doctor name]",
        { blank: blank(null, "the hospital's default consultation fee (consultation items)") },
      ),
      list(
        "visit_type",
        CONSULTATION_VISIT_TYPES,
        "Consultation items only (required for them): which visit this fee is for — New or Follow Up. Investigation visits have no consultation fee.",
        "Follow Up",
        { blank: blank(null, "not a consultation item") },
      ),
      text(
        "test_name",
        "Test items only (required for them): the test's name exactly as in Scribe's test catalogue. A test that is only in the lab report catalogue must be added to the test catalogue by an admin first.",
        "HbA1c",
        { blank: blank(null, "not a test item") },
      ),
      active(),
    ],
  },
  {
    name: "Categories",
    key: ["category_code"],
    purpose:
      "Patient categories and sub-categories (CGHS › CGHS Paid, CGHS Referral, Pensioner). See the CGHS example below.",
    columns: [
      text(
        "category_code",
        "Unique code: 2–32 characters, lower-case letters, digits and _ only. The code general is reserved: it means patients with no category.",
        "pensioner",
        { required: true },
      ),
      text("label", "Name shown to the desk and on the bill.", "Pensioner", { required: true }),
      text(
        "parent_code",
        "For a sub-category, the parent's category_code. Only two levels: a sub-category can't have its own sub-categories.",
        "cghs",
        { blank: blank(null, "a main category") },
      ),
      text("payer_name", "Who the claimed amount is collected from.", "[CGHS payer name]", {
        blank: blank(null, "the parent category's payer (sub-categories)"),
      }),
      yesNo("requires_ref", "yes = the desk must enter the patient's card number.", "yes"),
      yesNo(
        "requires_referral",
        "yes = the desk must enter the referral / form number on the bill.",
        "yes",
      ),
      yesNo("requires_referral_doc", "yes = a scan of the referral form must be attached.", "no"),
      yesNo(
        "print_on_bill",
        "yes = the category name and card number (last 4 digits) are printed on the bill.",
        "yes",
      ),
      yesNo("allow_pay_later", "yes / no overrides the hospital's pay-later setting.", "", {
        blank: blank(null, "follow the hospital's pay-later setting"),
      }),
      number("daily_cap", "Most patients of this category per day.", "", { blank: NO_LIMIT }),
      active(),
    ],
  },
  {
    name: "Category rules",
    key: ["category_code", "rule_name"],
    purpose:
      "Who falls into a category automatically. A category saved on the patient's record always wins over these rules.",
    columns: [
      text("category_code", "The category the rule puts patients into.", "senior_citizen", {
        required: true,
      }),
      text("rule_name", "A name for the rule, unique inside its category.", "Age 60 and over", {
        required: true,
      }),
      number("min_age", "Youngest age that matches.", 60, {
        blank: blank(null, "no lower limit"),
      }),
      number("max_age", "Oldest age that matches.", "", { blank: blank(null, "no upper limit") }),
      list("gender", GENDERS, "Only this gender.", "", { blank: ANY }),
      yesNo("requires_card", "yes = only patients who have a card number saved.", "no"),
      list(
        "mode",
        CATEGORY_RULE_MODES,
        "suggest = the desk is shown a one-tap suggestion; auto = applied by itself.",
        "suggest",
        { required: true },
      ),
      number("priority", "When two rules match, the smaller number wins.", 100, {
        blank: PRIORITY,
      }),
      active(),
    ],
  },
  {
    name: "Category rates",
    key: ["category_code", "item_code", "valid_from"],
    purpose:
      "A category's own price, bill name or bill code for one item. For doctors' fees the Consultant fees sheet is easier.",
    columns: [
      text("category_code", "The category or sub-category.", "cghs", { required: true }),
      text("item_code", "The item from the Items sheet.", "LAB-HBA1C", { required: true }),
      date(
        "valid_from",
        "Date this rate starts. Using the same date again updates the same row.",
        "2026-10-01",
        { required: true },
      ),
      number(
        "rate",
        "Price for this category in rupees. Leave blank to keep the General price and only change the bill name or code.",
        180,
        { blank: blank(null, "the item's General price") },
      ),
      text("bill_name", "Name printed on the bill for this category.", "", {
        blank: blank(null, "the item's name"),
      }),
      text(
        "bill_code",
        "Code printed on the bill for this category. Must not be the same as any discount code.",
        "[bill code]",
        { blank: blank(null, "no code printed") },
      ),
      date("valid_to", "Last day of this rate.", "", { blank: NO_END }),
    ],
  },
  {
    name: "Payment rules",
    key: ["category_code", "rule_name"],
    purpose:
      "What a category's patient pays at the counter, for a whole group, a subgroup or one item. No rule = the patient pays in full.",
    columns: [
      text("category_code", "The category or sub-category the rule is for.", "cghs_paid", {
        required: true,
      }),
      text("rule_name", "A name for the rule, unique inside its category.", "Lab 20%", {
        required: true,
      }),
      text(
        "group_code",
        "Fill at most one of group_code, subgroup_code, item_code. All three blank = every item.",
        "LAB",
        { blank: blank(null, "see group_code") },
      ),
      text("subgroup_code", "See group_code.", "", { blank: blank(null, "see group_code") }),
      text("item_code", "See group_code. One item beats a subgroup, which beats a group.", "", {
        blank: blank(null, "see group_code"),
      }),
      text("visit_types", "Comma-separated visit types this rule is for.", "New, Follow Up", {
        blank: blank(null, "every visit type"),
      }),
      list(
        "patient_pays",
        PATIENT_PAYS,
        "What the patient pays. See the value list above.",
        "percent",
        { required: true },
      ),
      number(
        "patient_value",
        "Rupees for amount, percent for percent. Leave blank for full and nothing.",
        20,
        { blank: blank(null, "nothing (full and nothing need no value)") },
      ),
      list(
        "remainder",
        REMAINDERS,
        "Where the rest of the price goes. See the value list above.",
        "claim",
        { required: true },
      ),
      date("valid_from", "Date the rule starts.", "", { blank: START_TODAY }),
      date("valid_to", "Last day of the rule.", "", { blank: NO_END }),
      number("priority", "When two rules match at the same level, the smaller number wins.", "", {
        blank: PRIORITY,
      }),
      active(),
    ],
  },
  {
    name: "Consultant fees",
    key: ["doctor", "visit_type", "category_code"],
    purpose: "Each doctor's fee in each category and what the patient pays. See the example below.",
    columns: [
      text(
        "doctor",
        "The doctor's name exactly as in Scribe, or the doctor's id if two doctors share a name.",
        "[doctor name]",
        { required: true },
      ),
      list(
        "visit_type",
        CONSULTATION_VISIT_TYPES,
        "Which visit this fee is for — New or Follow Up. Investigation visits have no consultation fee.",
        "",
        { blank: blank(null, "both New and Follow Up for this doctor") },
      ),
      text("category_code", "The category or sub-category.", "pensioner", { required: true }),
      number("fee", "The doctor's fee in this category, in rupees.", 800, { required: true }),
      list(
        "patient_pays",
        PATIENT_PAYS,
        "What the patient pays at the counter. See the value list above.",
        "nothing",
        { required: true },
      ),
      number(
        "patient_value",
        "Rupees for amount, percent for percent. Leave blank for full and nothing.",
        "",
        { blank: blank(null, "nothing (full and nothing need no value)") },
      ),
      list(
        "remainder",
        REMAINDERS,
        "Where the rest of the fee goes. See the value list above.",
        "claim",
        { required: true },
      ),
      text("bill_name", "Name printed on the bill.", "", {
        blank: blank(null, "the consultation item's name"),
      }),
      text("bill_code", "Code printed on the bill, e.g. for CGHS.", "[bill code]", {
        blank: blank(null, "no code printed"),
      }),
      date("valid_from", "Date this fee starts.", "", { blank: START_TODAY }),
      date("valid_to", "Last day of this fee.", "", { blank: NO_END }),
    ],
  },
  {
    name: "Discounts",
    key: ["rule_name"],
    purpose:
      "Coupon codes the desk types, and discounts that apply by themselves. Reception can never type a discount amount.",
    columns: [
      text("rule_name", "Unique name for the discount.", "[discount name]", {
        required: true,
      }),
      text(
        "code",
        "What the desk types. Required when method is code, blank when auto. Unique, no spaces, never the same as a bill code.",
        "BANSHALI20",
        { blank: blank(null, "no code (only for method auto)") },
      ),
      list("method", DISCOUNT_METHODS, "See the value list above.", "code", {
        required: true,
      }),
      list(
        "kind",
        DISCOUNT_KINDS,
        "percent = % off; flat = rupees off; fixed_price = the line costs this amount.",
        "percent",
        { required: true },
      ),
      number("value", "The percent, or the rupees, depending on kind.", 20, { required: true }),
      number("max_discount", "Largest discount in rupees for a percent discount.", 300, {
        blank: blank(null, "no cap"),
      }),
      text("groups", "Comma-separated group codes it applies to.", "OPD", { blank: ALL }),
      text("subgroups", "Comma-separated subgroup codes.", "", { blank: ALL }),
      text("items", "Comma-separated item codes.", "", { blank: ALL }),
      text(
        "doctors",
        "Comma-separated doctor names or ids. Makes it a coupon for these doctors only.",
        "[doctor name], [doctor name]",
        { blank: blank(null, "all doctors") },
      ),
      text("visit_types", "Comma-separated visit types.", "", { blank: ALL }),
      text(
        "categories",
        "Comma-separated category codes. general = patients with no category. A main category also covers its sub-categories.",
        "general",
        { blank: blank(null, "all categories") },
      ),
      number("min_age", "Youngest age that gets it.", "", {
        blank: blank(null, "no lower limit"),
      }),
      number("max_age", "Oldest age that gets it.", "", { blank: blank(null, "no upper limit") }),
      list("gender", GENDERS, "Only this gender.", "", { blank: ANY }),
      date("valid_from", "First day it can be used.", "2026-10-01", { blank: START_TODAY }),
      date("valid_to", "Last day it can be used.", "2026-12-31", { blank: NO_END }),
      number("max_uses_total", "Most uses ever.", "", { blank: NO_LIMIT }),
      number("max_uses_per_patient", "Most uses by one patient.", 1, { blank: NO_LIMIT }),
      number("max_uses_per_day", "Most uses in one day across all doctors (India time).", 10, {
        blank: NO_LIMIT,
      }),
      number("max_uses_per_doctor_per_day", "Most uses in one day for each doctor.", "", {
        blank: NO_LIMIT,
      }),
      number("priority", "When two discounts compete, the smaller number wins a tie.", "", {
        blank: PRIORITY,
      }),
      yesNo(
        "stackable",
        "yes = may be added on top of other stackable discounts (if the hospital setting allows).",
        "no",
      ),
      yesNo(
        "applies_on_scheme_rate",
        "yes = also applies to CGHS and other category patients, and reduces what they pay.",
        "no",
      ),
      text(
        "allowed_roles",
        "Comma-separated roles that may use the code: reception, reception_admin, admin.",
        "reception, reception_admin",
        { blank: blank(BILLING_ROLES, "all three roles") },
      ),
      active(),
    ],
  },
];

export const CATEGORY_DB_COLUMNS = {
  category_code: "code",
  label: "label",
  parent_code: "parent_code",
  payer_name: "payer_name",
  requires_ref: "requires_ref",
  requires_referral: "requires_referral",
  requires_referral_doc: "requires_referral_doc",
  print_on_bill: "print_category_on_bill",
  allow_pay_later: "allow_pay_later",
  daily_cap: "daily_cap",
  active: "is_active",
};

export const CATEGORY_RULE_DB_COLUMNS = {
  category_code: "scheme_code",
  rule_name: "name",
  min_age: "min_age",
  max_age: "max_age",
  gender: "gender",
  requires_card: "requires_card",
  mode: "mode",
  priority: "priority",
  active: "is_active",
};

export const CATEGORY_RATE_DB_COLUMNS = {
  category_code: "scheme_code",
  item_code: "service_item_id",
  valid_from: "valid_from",
  rate: "rate",
  bill_name: "bill_name",
  bill_code: "bill_code",
  valid_to: "valid_to",
};

export const PAYMENT_RULE_DB_COLUMNS = {
  category_code: "scheme_code",
  rule_name: "name",
  group_code: "group_id",
  subgroup_code: "subgroup_id",
  item_code: "service_item_id",
  visit_types: "visit_types",
  patient_pays: "patient_pays",
  patient_value: "patient_value",
  remainder: "remainder",
  valid_from: "valid_from",
  valid_to: "valid_to",
  priority: "priority",
  active: "is_active",
};

export const DISCOUNT_DB_COLUMNS = {
  rule_name: "name",
  code: "code",
  method: "method",
  kind: "kind",
  value: "value",
  max_discount: "max_discount",
  groups: "group_ids",
  subgroups: "subgroup_ids",
  items: "service_item_ids",
  doctors: "doctor_ids",
  visit_types: "visit_types",
  categories: "scheme_codes",
  min_age: "min_age",
  max_age: "max_age",
  gender: "gender",
  valid_from: "valid_from",
  valid_to: "valid_to",
  max_uses_total: "max_uses_total",
  max_uses_per_patient: "max_uses_per_patient",
  max_uses_per_day: "max_uses_per_day",
  max_uses_per_doctor_per_day: "max_uses_per_doctor_per_day",
  priority: "priority",
  stackable: "stackable",
  applies_on_scheme_rate: "applies_on_scheme_rate",
  allowed_roles: "allowed_roles",
  active: "is_active",
};

export const README_SHEET = "Read me";

export const LATER_SHEETS = [];

export const ERROR_COLUMN = "error";

export const isExampleKey = (text) => /^\s*example/i.test(String(text ?? ""));

export const isLaterSheet = (name) => LATER_SHEETS.includes(name);

export const TEMPLATE_SHEET_NAMES = [...IMPORT_SHEETS.map((sheet) => sheet.name), README_SHEET];

export function sheetByName(name) {
  return IMPORT_SHEETS.find((sheet) => sheet.name === name) ?? null;
}

export function blankValue(sheetName, columnName) {
  const found = sheetByName(sheetName)?.columns.find((c) => c.name === columnName);
  if (!found || found.required) return undefined;
  return found.blank.value;
}

const UNREADABLE = Symbol("unreadable");

const cellValue = (raw) => {
  if (!raw || typeof raw !== "object" || raw instanceof Date) return raw;
  if ("error" in raw) return { [UNREADABLE]: "excel_error", detail: raw.error };
  if ("formula" in raw || "sharedFormula" in raw) {
    return raw.result === undefined ? { [UNREADABLE]: "no_result" } : cellValue(raw.result);
  }
  if ("result" in raw) return cellValue(raw.result);
  if (Array.isArray(raw.richText)) return raw.richText.map((part) => part.text).join("");
  if ("text" in raw) return cellValue(raw.text);
  return { [UNREADABLE]: "unknown" };
};

function unreadableError(column, value) {
  if (value[UNREADABLE] === "excel_error") {
    return `${column.name} shows an Excel error (${value.detail}); fix the cell and upload again`;
  }
  if (value[UNREADABLE] === "no_result") {
    return `${column.name} is a formula with no saved value; open the file in Excel, save it and upload again`;
  }
  return `${column.name} can't be read; type the value in plainly`;
}

const isBlankCell = (value) =>
  value === undefined || value === null || (typeof value === "string" && value.trim() === "");

const matchChoice = (values, input) =>
  values.find((v) => String(v).toLowerCase() === String(input).trim().toLowerCase());

const ISO_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

function parseDate(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  }
  if (typeof value === "number" && Number.isInteger(value) && value > 0 && value < 2958466) {
    return new Date(EXCEL_EPOCH + value * 86400000).toISOString().slice(0, 10);
  }
  const match = ISO_DATE.exec(String(value).trim());
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
    ? `${match[1]}-${match[2]}-${match[3]}`
    : null;
}

function parseNumber(column, value) {
  const text = typeof value === "number" ? null : String(value).trim();
  if (text !== null && !/^-?\d+(\.\d+)?$/.test(text)) {
    return { error: `${column.name} must be a plain number (no ₹ sign, no commas)` };
  }
  const n = typeof value === "number" ? value : Number(text);
  if (!Number.isFinite(n)) return { error: `${column.name} must be a number` };
  if (n < column.min) {
    return { error: `${column.name} can't be less than ${column.min}` };
  }
  if (column.numberKind === "money") {
    const paise = Number(n.toFixed(2));
    if (Math.abs(paise - n) > 1e-9) {
      return { error: `${column.name} can have at most 2 decimals (paise)` };
    }
    if (paise > MONEY_MAX) return { error: `${column.name} is too large (at most ${MONEY_MAX})` };
    return { value: paise };
  }
  if (!Number.isInteger(n)) return { error: `${column.name} must be a whole number` };
  if (Math.abs(n) > INT_MAX) return { error: `${column.name} is too large (at most ${INT_MAX})` };
  return { value: n };
}

function parseList(column, value) {
  const parts = [];
  for (const part of String(value).split(",")) {
    const item = part.trim();
    if (!item || parts.some((p) => p.toLowerCase() === item.toLowerCase())) continue;
    parts.push(item);
  }
  if (!parts.length) return blankOf(column);
  if (!column.choices) return { value: parts };
  const unknown = parts.filter((p) => !matchChoice(column.choices, p));
  if (unknown.length) {
    return {
      error: `${column.name}: ${unknown.join(", ")} ${unknown.length === 1 ? "is" : "are"} not allowed; use ${column.choices.join(", ")}`,
    };
  }
  return { value: parts.map((p) => matchChoice(column.choices, p)) };
}

function blankOf(column) {
  return column.required
    ? { error: `${column.name} is required` }
    : { value: column.blank.value, blank: true };
}

function parseText(column, value) {
  const text = String(value).trim();
  if (text.length > column.maxLength) {
    return { error: `${column.name} can be at most ${column.maxLength} characters` };
  }
  if (column.code && /\s/.test(text)) return { error: `${column.name} can't contain spaces` };
  return { value: text };
}

export function parseCell(column, raw) {
  const value = cellValue(raw);
  if (value && typeof value === "object" && UNREADABLE in value) {
    return { error: unreadableError(column, value) };
  }
  if (isBlankCell(value)) return blankOf(column);
  if (value instanceof Date && column.type !== "date") {
    return {
      error: `${column.name} is a date, so Excel has probably changed what was typed; format the column as Text and type it again`,
    };
  }
  switch (column.type) {
    case "number":
      return parseNumber(column, value);
    case "date": {
      const date = parseDate(value);
      return date ? { value: date } : { error: `${column.name} must be a date like 2026-10-01` };
    }
    case "boolean": {
      if (typeof value === "boolean") return { value };
      const answer = String(value).trim().toLowerCase();
      if (["yes", "y", "true"].includes(answer)) return { value: true };
      if (["no", "n", "false"].includes(answer)) return { value: false };
      return { error: `${column.name} must be yes or no` };
    }
    case "list": {
      const found = matchChoice(column.values, value);
      return found === undefined
        ? { error: `${column.name} must be one of: ${column.values.join(", ")}` }
        : { value: found };
    }
    default:
      return column.multi ? parseList(column, value) : parseText(column, value);
  }
}

export function parseRow(sheet, cells) {
  const values = {};
  const errors = [];
  for (const column of sheet.columns) {
    const result = parseCell(column, cells?.[column.name]);
    if (result.error) errors.push({ column: column.name, message: result.error });
    else values[column.name] = result.value;
  }
  return { values, errors };
}

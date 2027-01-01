import { z } from "zod";
import {
  AUDIT_BILL_KINDS,
  AUDIT_BILL_SORTS,
  AUDIT_CLAIM_STATUSES,
  AUDIT_DOCUMENTS,
  AUDIT_ITEM_KINDS,
  AUDIT_ITEM_SORTS,
  AUDIT_LINE_SOURCES,
  AUDIT_PAYMENT_MODES,
  AUDIT_PAYMENT_STATES,
  AUDIT_SEARCH_MAX,
  AUDIT_STATUSES,
  TIME_TEXT,
} from "../../shared/billingAudit.js";
import {
  CONSULTATION_ITEM_VISIT_TYPES,
  FOLLOW_UP_WINDOW_MAX_DAYS,
  PRICE_LIST_SAVE_MAX,
  RECENT_FOLLOW_UP,
} from "../../shared/billingVocab.js";
import { CATEGORY_RULE_MODES, GENDERS, ITEM_KINDS } from "../services/billing/importColumns.js";
import { STACKING_MODES } from "../services/billing/billingSettings.js";
import { cleanDate, INT_MAX, MONEY_MAX } from "../services/billing/common.js";
import { IMPORT_HISTORY_PAGE_MAX } from "../services/billing/importHistory.js";
import {
  DECIDE_AT_ONCE,
  DECISIONS,
  OUTCOMES,
  ROW_STATUSES,
  SEARCH_MAX,
  SHEET_NAMES,
} from "../services/billing/importSessions.js";
import { MAX_BILL_CODES, MAX_BILL_LINES } from "../services/billing/priceBill.js";
import {
  LINE_SOURCES,
  NUMBER_TEXT_MAX as SEALED_MAX,
  TEXT_MAX as BILL_TEXT_MAX,
} from "../services/billing/bills.js";
import {
  PAYMENTS_AT_ONCE,
  PAYMENT_MODES,
  REFERENCE_MAX as PAYMENT_REFERENCE_MAX,
} from "../services/billing/payments.js";
import {
  NOTE_MAX as SHIFT_NOTE_MAX,
  STATUSES as SHIFT_STATUSES,
  NEW_TAKE_MODES,
  TAKE_MODES,
} from "../services/billing/cashShifts.js";
import {
  KINDS as REQUEST_KIND_LABELS,
  STATUSES as REQUEST_STATUSES,
  TEXT_MAX as REQUEST_TEXT_MAX,
} from "../services/billing/billingRequests.js";
import {
  BILLING_ROLES,
  CONSULTANT_FEES_PAGE_SIZE_MAX,
  DISCOUNT_KINDS,
  DISCOUNT_METHODS,
  DUE_AGES,
  DUE_SORTS,
  MEMBERSHIP_APPOINTMENT_FILTERS,
  MEMBERSHIP_CARD_STATUSES,
  MEMBERSHIP_SORTS,
  DEPOSIT_MODE,
  HEALTHRAY_MODE,
  PREPAID_MODE,
  PATIENT_PAYS,
  PAYBACK_MODES,
  REFUND_MODES,
  REMAINDERS,
  UPI_APPS,
  VISIT_TYPES,
  YES_NO,
} from "../../shared/billingVocab.js";
import { NOTE_REQUIRED_REFUND_REASON, REFUND_REASON_VALUES } from "../../shared/refundReasons.js";
import { ORDERING_CANCEL_REASON_VALUES } from "../../shared/testCancelReasons.js";
import { REFUND_LINES_MAX } from "../services/billing/creditNotes.js";
import {
  BILLS_AT_ONCE as CLAIM_BILLS_AT_ONCE,
  FILTER_TEXT_MAX as CLAIM_FILTER_MAX,
  NOTE_MAX as CLAIM_NOTE_MAX,
  REFERENCE_MAX as CLAIM_REFERENCE_MAX,
} from "../services/billing/cghsRegister.js";

const MONEY_TEXT = /^\d+(\.\d{1,2})?$/;
const WHOLE_TEXT = /^\d+$/;
const DATE_TEXT = /^\d{4}-\d{2}-\d{2}$/;
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const twoDecimals = (n) => Number(n.toFixed(2)) === n;
const withinInt = (v) => Math.abs(Number(v)) <= INT_MAX;
const withinMoney = (v) => Number(v) <= MONEY_MAX;
const TOO_BIG = `is too large (at most ${INT_MAX})`;
const TOO_MUCH = `is too large (at most ${MONEY_MAX})`;

export const money = z.union([
  z
    .number()
    .nonnegative("must be 0 or more")
    .refine(twoDecimals, "can have at most 2 decimals (paise)")
    .refine(withinMoney, TOO_MUCH),
  z
    .string()
    .trim()
    .regex(MONEY_TEXT, { message: "must be an amount like 1200 or 1200.50", abort: true })
    .refine(withinMoney, TOO_MUCH),
]);

const percent = z.union([
  z.number().min(0).max(100).refine(twoDecimals, "can have at most 2 decimals"),
  z.string().trim().regex(MONEY_TEXT, "must be a percentage like 18 or 12.5"),
]);

const whole = z.union([
  z.number().int("must be a whole number").nonnegative("must be 0 or more").max(INT_MAX, TOO_BIG),
  z
    .string()
    .trim()
    .regex(WHOLE_TEXT, { message: "must be a whole number", abort: true })
    .refine(withinInt, TOO_BIG),
]);

const bigWhole = z.union([
  z.number().int("must be a whole number").nonnegative("must be 0 or more"),
  z.string().trim().regex(WHOLE_TEXT, "must be a whole number"),
]);

const id = z.union([
  z.number().int("must be a whole number").positive("must be 1 or more").max(INT_MAX, TOO_BIG),
  z
    .string()
    .trim()
    .regex(/^[1-9]\d*$/, { message: "must be an id", abort: true })
    .refine(withinInt, TOO_BIG),
]);

const blank = z.literal("");
const code = z
  .string()
  .trim()
  .min(1, { message: "can't be blank", abort: true })
  .max(40)
  .regex(/^\S+$/, "can't contain spaces");
const name = z.string().trim().min(1, "can't be blank").max(200);
const text = (max) => z.string().max(max);
const date = z.string().trim().regex(DATE_TEXT, "must be a date like 2026-10-01");
const flag = z.boolean();

const atLeastOne = (schema) =>
  schema.refine((body) => Object.keys(body).length > 0, "send at least one field to change");

const groupFields = {
  code,
  name,
  sort_order: z.union([
    z.number().int().min(-INT_MAX, TOO_BIG).max(INT_MAX, TOO_BIG),
    blank,
    z
      .string()
      .trim()
      .regex(/^-?\d+$/, { message: "must be a whole number", abort: true })
      .refine(withinInt, TOO_BIG),
  ]),
};

export const billingGroupCreateSchema = z.strictObject({
  code,
  name,
  sort_order: groupFields.sort_order.optional(),
});
export const billingGroupUpdateSchema = atLeastOne(z.strictObject(groupFields).partial());

export const billingSubgroupCreateSchema = z.strictObject({
  group_id: id,
  code,
  name,
  sort_order: groupFields.sort_order.optional(),
});
export const billingSubgroupUpdateSchema = atLeastOne(
  z.strictObject({ ...groupFields, group_id: id }).partial(),
);

export const billingActiveSchema = z.strictObject({ is_active: flag });

const taxFields = {
  code,
  sac_hsn: z.union([
    z
      .string()
      .trim()
      .regex(/^(\d{4}|\d{6}|\d{8})?$/, "must be 4, 6 or 8 digits"),
    z.null(),
  ]),
  rate_pct: z.union([percent, blank]),
};
export const billingTaxCodeCreateSchema = z.strictObject({
  code,
  sac_hsn: taxFields.sac_hsn.optional(),
  rate_pct: taxFields.rate_pct.optional(),
});
export const billingTaxCodeUpdateSchema = atLeastOne(z.strictObject(taxFields).partial());

const itemFields = {
  code,
  name,
  subgroup_id: id,
  base_price: money,
  unit: z.string().trim().min(1).max(30),
  allow_quantity: flag,
  max_quantity: z.union([whole, z.null(), blank]),
  tax_code_id: z.union([id, z.null()]),
  price_includes_tax: flag,
  price_per_patient: flag,
  is_outsourced: flag,
  no_charge: flag,
  kind: z.enum(ITEM_KINDS),
  doctor_id: z.union([id, z.null()]),
  visit_type: z.union([z.enum([...CONSULTATION_ITEM_VISIT_TYPES, RECENT_FOLLOW_UP]), z.null()]),
  follow_up_within_days: z.preprocess(
    (value) => (value === "" ? null : typeof value === "string" ? Number(value) : value),
    z
      .number("must be a whole number of days")
      .int("must be a whole number of days")
      .min(1, `must be 1 to ${FOLLOW_UP_WINDOW_MAX_DAYS} days`)
      .max(FOLLOW_UP_WINDOW_MAX_DAYS, `must be 1 to ${FOLLOW_UP_WINDOW_MAX_DAYS} days`)
      .nullable(),
  ),
  test_catalog_id: z.union([
    z.string().trim().regex(UUID_TEXT, "must be a catalogue test id"),
    z.null(),
  ]),
};
export const billingItemCreateSchema = z
  .strictObject({
    code: itemFields.code,
    name: itemFields.name,
    subgroup_id: itemFields.subgroup_id.optional(),
    base_price: itemFields.base_price,
    kind: itemFields.kind,
    unit: itemFields.unit.optional(),
    allow_quantity: itemFields.allow_quantity.optional(),
    max_quantity: itemFields.max_quantity.optional(),
    tax_code_id: itemFields.tax_code_id.optional(),
    price_includes_tax: itemFields.price_includes_tax.optional(),
    price_per_patient: itemFields.price_per_patient.optional(),
    is_outsourced: itemFields.is_outsourced.optional(),
    no_charge: itemFields.no_charge.optional(),
    doctor_id: itemFields.doctor_id.optional(),
    visit_type: itemFields.visit_type.optional(),
    follow_up_within_days: itemFields.follow_up_within_days.optional(),
    test_catalog_id: itemFields.test_catalog_id.optional(),
  })
  .superRefine((item, ctx) => {
    if (item.subgroup_id === undefined && item.kind !== "consultation") {
      ctx.addIssue({
        code: "invalid_type",
        expected: "number",
        path: ["subgroup_id"],
        message: "Invalid input",
      });
    }
  });
export const billingItemUpdateSchema = atLeastOne(
  z.strictObject({ ...itemFields, reason: text(500) }).partial(),
);
export const billingItemAliasCreateSchema = z.strictObject({ name });

const categoryFields = {
  label: name,
  color: z.string().trim().max(30),
  parent_code: z.union([code, z.null(), blank]),
  payer_name: z.union([text(200), z.null()]),
  requires_ref: flag,
  requires_referral: flag,
  requires_referral_doc: flag,
  print_category_on_bill: flag,
  allow_pay_later: z.union([flag, z.null(), blank]),
  daily_cap: z.union([whole, z.null(), blank]),
  sort_order: groupFields.sort_order,
};
export const billingCategoryCreateSchema = z.strictObject({
  code,
  ...Object.fromEntries(
    Object.entries(categoryFields).map(([key, schema]) => [
      key,
      key === "label" ? schema : schema.optional(),
    ]),
  ),
});
export const billingCategoryCopySchema = z.strictObject({
  code,
  label: categoryFields.label,
  parent_code: categoryFields.parent_code.optional(),
  sub_categories: z
    .array(z.strictObject({ from_code: code, code, label: categoryFields.label.optional() }))
    .max(100)
    .optional(),
});
export const billingCategoryUpdateSchema = atLeastOne(
  z.strictObject({ ...categoryFields, is_active: flag }).partial(),
);

const ruleFields = {
  scheme_code: code,
  name,
  min_age: z.union([whole, z.null(), blank]),
  max_age: z.union([whole, z.null(), blank]),
  gender: z.union([z.enum(GENDERS), z.null(), blank]),
  requires_card: flag,
  mode: z.enum(CATEGORY_RULE_MODES),
  priority: z.union([whole, blank]),
};
export const billingCategoryRuleCreateSchema = z.strictObject({
  scheme_code: ruleFields.scheme_code,
  name: ruleFields.name,
  min_age: ruleFields.min_age.optional(),
  max_age: ruleFields.max_age.optional(),
  gender: ruleFields.gender.optional(),
  requires_card: ruleFields.requires_card.optional(),
  mode: ruleFields.mode.optional(),
  priority: ruleFields.priority.optional(),
});
export const billingCategoryRuleUpdateSchema = atLeastOne(z.strictObject(ruleFields).partial());

export const billingCategoryRateSaveSchema = z.strictObject({
  scheme_code: code,
  service_item_id: id,
  valid_from: z.union([date, blank]).optional(),
  valid_to: z.union([date, z.null(), blank]).optional(),
  rate: z.union([money, z.null(), blank]).optional(),
  bill_name: z.union([text(200), z.null()]).optional(),
  bill_code: z
    .union([z.string().trim().max(40).regex(/^\S*$/, "can't contain spaces"), z.null()])
    .optional(),
});

export const billingSettingsUpdateSchema = atLeastOne(
  z
    .strictObject({
      discount_stacking: z.enum(STACKING_MODES),
      allow_pay_later: flag,
      pay_later_limit: z.union([money, z.null(), blank]),
      max_codes_per_bill: z.union([whole, z.null(), blank]),
      gst_enabled: flag,
      gstin: z.union([z.string().trim().max(15), z.null()]),
      state_code: z.union([
        z
          .string()
          .trim()
          .regex(/^\d{2}$/, "must be 2 digits"),
        z.null(),
        blank,
      ]),
      legal_name: z.union([text(200), z.null()]),
      bill_footer: z.union([text(1000), z.null()]),
      auto_add_consultation: flag,
      auto_add_lab_case_tests: flag,
      bill_at_check_in: flag,
      cancel_charge_type: z.enum(["percent", "fixed"]),
      cancel_charge_pct: z.union([z.number().min(0).max(100), z.string().trim().max(10)]),
      cancel_charge_amount: z.union([z.number().min(0).max(100000), z.string().trim().max(12)]),
    })
    .partial(),
);

export const billingSeriesSaveSchema = z.strictObject({
  series: code,
  fy: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}$/, "must look like 2026-27"),
  prefix: z.string().max(30).optional(),
  number_width: z.union([whole, blank]).optional(),
  next_no: z.union([bigWhole, blank]).optional(),
});

export const patientFileSeriesSaveSchema = z.strictObject({
  series: code.optional(),
  prefix: z.string().max(30).optional(),
  number_width: z.union([whole, blank]).optional(),
  next_no: z.union([bigWhole, blank]).optional(),
});

const trueFalse = z
  .enum(["true", "false"], { message: "must be true or false" })
  .transform((v) => v === "true");
const queryId = z
  .string()
  .trim()
  .regex(/^[1-9]\d*$/, "must be an id")
  .refine(withinInt, TOO_BIG);

export const billingItemListQuerySchema = z.strictObject({
  q: z.string().max(100).optional(),
  groupId: queryId.optional(),
  subgroupId: queryId.optional(),
  kind: z.enum(ITEM_KINDS).optional(),
  doctorId: queryId.optional(),
  active: trueFalse.optional(),
  outsourced: trueFalse.optional(),
  limit: z.string().regex(WHOLE_TEXT).optional(),
  offset: z.string().regex(WHOLE_TEXT).optional(),
});

export const billingListQuerySchema = z.strictObject({
  activeOnly: trueFalse.optional(),
  schemeCode: code.optional(),
});

export const billingCategoryRateDeleteQuerySchema = z.strictObject({
  reopen_previous: trueFalse.optional(),
});

export const billingRateGridQuerySchema = z.strictObject({
  date: date.optional(),
  groupId: queryId.optional(),
  subgroupId: queryId.optional(),
  q: z.string().max(100).optional(),
  limit: z.string().regex(WHOLE_TEXT).optional(),
  offset: z.string().regex(WHOLE_TEXT).optional(),
});

export const billingPriceListQuerySchema = z.strictObject({
  date: date.optional(),
  kind: z.enum(ITEM_KINDS).optional(),
  groupId: queryId.optional(),
  q: z.string().max(100).optional(),
  limit: z.string().regex(WHOLE_TEXT).optional(),
  offset: z.string().regex(WHOLE_TEXT).optional(),
});

export const billingPriceListSaveSchema = z.strictObject({
  valid_from: z.union([date, blank]).optional(),
  valid_to: z.union([date, blank]).optional(),
  changes: z
    .array(
      z.strictObject({
        scheme_code: code,
        service_item_id: id,
        rate: money,
      }),
    )
    .min(1, "must list at least one price")
    .max(PRICE_LIST_SAVE_MAX, `can hold at most ${PRICE_LIST_SAVE_MAX} prices at a time`),
});

export const billingPriceListRenewSchema = z.strictObject({
  end_date: z.union([date, blank]).optional(),
});

export const IMPORT_FILE_NAME_MAX = 200;

export const billingImportFileQuerySchema = z.strictObject({
  fileName: z
    .string({ error: "is required" })
    .trim()
    .min(1, { message: "can't be blank", abort: true })
    .max(IMPORT_FILE_NAME_MAX)
    .regex(/\.xlsx$/i, "must end in .xlsx — upload the Excel template"),
});

export const billingImportHistoryQuerySchema = z.strictObject({
  limit: z
    .string()
    .trim()
    .regex(WHOLE_TEXT, { message: "must be a whole number", abort: true })
    .refine(
      (v) => Number(v) >= 1 && Number(v) <= IMPORT_HISTORY_PAGE_MAX,
      `must be between 1 and ${IMPORT_HISTORY_PAGE_MAX}`,
    )
    .optional(),
  offset: z
    .string()
    .trim()
    .regex(WHOLE_TEXT, { message: "must be a whole number", abort: true })
    .refine(withinInt, TOO_BIG)
    .optional(),
});

const OLDEST_AGE = 150;

const pricedId = (what) =>
  z.union(
    [
      z
        .number()
        .int(`${what} must be an id`)
        .positive(`${what} must be an id`)
        .max(INT_MAX, TOO_BIG),
      z
        .string()
        .trim()
        .regex(/^[1-9]\d*$/, { message: `${what} must be an id`, abort: true })
        .refine(withinInt, TOO_BIG),
    ],
    {
      error: (issue) =>
        issue.input === undefined ? `${what} is required` : `${what} must be an id`,
    },
  );

const pricedQuantity = z.union([
  z
    .number()
    .int("quantity must be a whole number")
    .positive("quantity must be 1 or more")
    .max(INT_MAX, TOO_BIG),
  z
    .string()
    .trim()
    .regex(/^[1-9]\d*$/, { message: "quantity must be a whole number of 1 or more", abort: true })
    .refine(withinInt, TOO_BIG),
]);

const pricedVisitType = z.enum(VISIT_TYPES, {
  message: `must be one of: ${VISIT_TYPES.join(", ")}`,
});

const objectOnly = (message) => ({
  error: (issue) => (issue.code === "invalid_type" ? message : undefined),
});

const realDate = (text) => {
  try {
    return cleanDate(text, "Date") === text;
  } catch {
    return false;
  }
};

const numberValue = z.union([
  z.number().refine(Number.isFinite, "must be a number"),
  z
    .string()
    .trim()
    .regex(/^-?\d+(\.\d+)?$/, "must be a number"),
  z.null(),
  blank,
]);
const optionalId = z.union([id, z.null(), blank]);
const fromDate = z.union([date.refine(realDate, "must be a date like 2026-10-01"), blank]);
const toDate = z.union([date.refine(realDate, "must be a date like 2026-10-01"), z.null(), blank]);
const visitTypes = z.union([
  z.array(z.enum(VISIT_TYPES, { message: `must be from: ${VISIT_TYPES.join(", ")}` })).max(3),
  z.null(),
]);
const remainder = z.union([z.enum(REMAINDERS), z.null(), blank]);
const priority = z.union([whole, blank]);

const patientAge = z
  .number({ error: "must be a whole number" })
  .int("must be a whole number")
  .min(0, "must be 0 or more")
  .max(OLDEST_AGE, `must be at most ${OLDEST_AGE}`)
  .nullable();

const pricedLine = z.strictObject(
  {
    item_id: pricedId("item"),
    quantity: pricedQuantity.optional(),
    visit_type: z
      .enum(VISIT_TYPES, { message: `visit type must be one of: ${VISIT_TYPES.join(", ")}` })
      .optional(),
    doctor_id: pricedId("doctor").optional(),
  },
  objectOnly("must be an item, like { item_id: 12 }"),
);

const pricingFields = {
  category: z.string({ error: "must be a category code" }).pipe(code).optional(),
  date: date.refine(realDate, "must be a date like 2026-10-01").optional(),
  visit_type: pricedVisitType.optional(),
  doctor_id: id.optional(),
  lines: z
    .array(pricedLine, { error: "must be a list of items" })
    .min(1, "list is empty: choose at least one item")
    .max(MAX_BILL_LINES, `list can have at most ${MAX_BILL_LINES} items`),
  codes: z
    .array(z.string({ error: "must be a list of codes" }).pipe(code), {
      error: "must be a list of codes",
    })
    .max(MAX_BILL_CODES, `can be at most ${MAX_BILL_CODES}`)
    .optional(),
};

const WHOLE_BILL = objectOnly("Send the bill as an object");

export const billingPreviewSchema = z
  .strictObject(
    {
      patient_id: id.optional(),
      appointment_id: id.optional(),
      ...pricingFields,
    },
    WHOLE_BILL,
  )
  .refine((body) => body.patient_id !== undefined || body.appointment_id !== undefined, {
    message: "Choose the patient or the appointment to bill",
  });

export const billingEstimateSchema = z.strictObject(
  {
    category: pricingFields.category,
    codes: pricingFields.codes,
    lines: z
      .array(
        pricedLine
          .pick({ item_id: true, quantity: true })
          .extend({ agreed_rate: numberValue.optional() }),
        {
          error: "must be a list of tests",
        },
      )
      .min(1, "list is empty: choose at least one test")
      .max(MAX_BILL_LINES, `list can have at most ${MAX_BILL_LINES} tests`),
    age: patientAge.optional(),
    gender: z.union([z.enum(GENDERS), z.null()]).optional(),
    home_collection: z.boolean({ error: "must be yes or no" }).optional(),
    manual_discount: z
      .strictObject({
        kind: z.enum(["percent", "flat"], { message: "must be percent or flat" }),
        value: numberValue,
      })
      .optional(),
  },
  objectOnly("Send the estimate as an object"),
);

const noRealPatient = z
  .undefined({
    error: "can't be sent: a rule test uses an age, gender and category, not a real patient",
  })
  .optional();

const draftRule = z.strictObject(
  {
    group_id: optionalId.optional(),
    subgroup_id: optionalId.optional(),
    service_item_id: optionalId.optional(),
    visit_types: visitTypes.optional(),
    patient_pays: z.enum(PATIENT_PAYS, { message: `must be one of: ${PATIENT_PAYS.join(", ")}` }),
    patient_value: numberValue.optional(),
    remainder: remainder.optional(),
  },
  objectOnly('must be a rule, like { patient_pays: "percent", patient_value: 20 }'),
);

export const billingRuleTestSchema = z.strictObject(
  {
    patient_id: noRealPatient,
    appointment_id: noRealPatient,
    age: patientAge.optional(),
    gender: z.union([z.enum(GENDERS), z.null()]).optional(),
    role: z
      .enum(BILLING_ROLES, { message: `must be one of: ${BILLING_ROLES.join(", ")}` })
      .optional(),
    draft_rule: draftRule.optional(),
    ...pricingFields,
  },
  WHOLE_BILL,
);

export const BILLING_PRICING_LABELS = {
  patient_id: "Patient",
  appointment_id: "Appointment",
  category: "Category",
  date: "Bill date",
  visit_type: "Visit type",
  doctor_id: "Consultant",
  lines: "Line",
  codes: "Discount codes",
  age: "Age",
  gender: "Gender",
  role: "Role",
  draft_rule: "Draft rule",
  home_collection: "Home collection",
  manual_discount: "Custom discount",
};

const paymentRuleFields = {
  scheme_code: code,
  name,
  group_id: optionalId,
  subgroup_id: optionalId,
  service_item_id: optionalId,
  visit_types: visitTypes,
  patient_pays: z.enum(PATIENT_PAYS),
  patient_value: numberValue,
  remainder,
  valid_from: fromDate,
  valid_to: toDate,
  priority,
};
export const billingPaymentRuleCreateSchema = z.strictObject({
  ...Object.fromEntries(
    Object.entries(paymentRuleFields).map(([key, schema]) => [
      key,
      ["scheme_code", "name", "patient_pays"].includes(key) ? schema : schema.optional(),
    ]),
  ),
});
export const billingPaymentRuleUpdateSchema = atLeastOne(
  z.strictObject(paymentRuleFields).partial(),
);

const idList = z.union([z.array(id).max(1000), z.null()]);
const limit = z.union([whole, z.null(), blank]);
const discountFields = {
  code: z.union([code, z.null(), blank]),
  name,
  method: z.enum(DISCOUNT_METHODS),
  kind: z.enum(DISCOUNT_KINDS),
  value: numberValue,
  max_discount: numberValue,
  group_ids: idList,
  subgroup_ids: idList,
  service_item_ids: idList,
  doctor_ids: idList,
  visit_types: visitTypes,
  scheme_codes: z.union([z.array(code).max(200), z.null()]),
  min_age: z.union([whole, z.null(), blank]),
  max_age: z.union([whole, z.null(), blank]),
  gender: z.union([z.enum(GENDERS), z.null(), blank]),
  valid_from: toDate,
  valid_to: toDate,
  max_uses_total: limit,
  max_uses_per_patient: limit,
  max_uses_per_day: limit,
  max_uses_per_doctor_per_day: limit,
  applies_per: z.enum(["line", "bill"]),
  priority,
  stackable: flag,
  applies_on_scheme_rate: flag,
  excludes_outsourced: flag,
  requires_all_items: flag,
  allowed_roles: z.union([
    z.array(z.enum(BILLING_ROLES, { message: `must be from: ${BILLING_ROLES.join(", ")}` })),
    z.null(),
  ]),
};
export const billingDiscountCreateSchema = z.strictObject({
  ...Object.fromEntries(
    Object.entries(discountFields).map(([key, schema]) => [
      key,
      ["name", "method", "kind", "value"].includes(key) ? schema : schema.optional(),
    ]),
  ),
});
export const billingDiscountUpdateSchema = atLeastOne(z.strictObject(discountFields).partial());

export const billingDiscountListQuerySchema = z.strictObject({
  activeOnly: trueFalse.optional(),
  method: z.enum(DISCOUNT_METHODS).optional(),
});

const pageNumber = z
  .string()
  .trim()
  .regex(/^[1-9]\d{0,8}$/, "must be a whole number, 1 or more");
const consultantFeePaging = {
  q: z.string().trim().max(100).optional(),
  page: z.union([pageNumber, blank]).optional(),
  page_size: z
    .union([
      pageNumber.refine(
        (n) => Number(n) <= CONSULTANT_FEES_PAGE_SIZE_MAX,
        `can be at most ${CONSULTANT_FEES_PAGE_SIZE_MAX}`,
      ),
      blank,
    ])
    .optional(),
};

export const billingConsultantFeeGridQuerySchema = z.strictObject({
  doctorId: queryId.optional(),
  schemeCode: code.optional(),
  date: date.refine(realDate, "must be a date like 2026-10-01").optional(),
  ...consultantFeePaging,
});

export const billingConsultantFeeNotPricedQuerySchema = z.strictObject({
  doctorId: queryId.optional(),
  ...consultantFeePaging,
});

export const billingConsultantFeeSaveSchema = z.strictObject({
  scheme_code: code,
  service_item_id: id,
  fee: z.union([money, z.null(), blank]).optional(),
  bill_name: z.union([text(200), z.null()]).optional(),
  bill_code: z
    .union([z.string().trim().max(40).regex(/^\S*$/, "can't contain spaces"), z.null()])
    .optional(),
  patient_pays: z.enum(PATIENT_PAYS).optional(),
  patient_value: z.union([money, z.null(), blank]).optional(),
  remainder: remainder.optional(),
  valid_from: fromDate.optional(),
  valid_to: toDate.optional(),
});

export const billingConsultantFeeClearQuerySchema = z.strictObject({
  date: date.refine(realDate, "must be a date like 2026-10-01").optional(),
});

export const billingConsultantFeeCopySchema = z.strictObject({
  from_scheme_code: code,
  to_scheme_code: code,
  valid_from: fromDate.optional(),
  date: date.refine(realDate, "must be a date like 2026-10-01").optional(),
});

const planCount = z
  .number()
  .int("must be a whole number")
  .min(0, "must be 0 or more")
  .max(1000, "can be at most 1000");

const planFields = {
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_-]{2,30}$/, "must be 2 to 30 letters, digits, - or _"),
  name: z.string().trim().min(1, "can't be blank").max(120),
  price: z
    .number()
    .nonnegative("must be 0 or more")
    .refine(twoDecimals, "can have at most 2 decimals (paise)")
    .refine(withinMoney, TOO_MUCH),
  consult_count: planCount,
  dietitian_count: planCount,
  lab_discount_pct: z.number().min(0).max(100).refine(twoDecimals, "can have at most 2 decimals"),
  lab_excludes_outsourced: flag,
};

export const billingMembershipPlanCreateSchema = z
  .strictObject(planFields)
  .refine(
    (plan) => plan.consult_count + plan.dietitian_count > 0,
    "A plan must include at least one consultation or dietitian visit",
  );

export const billingMembershipPlanUpdateSchema = atLeastOne(z.strictObject(planFields).partial());

export const billingMembershipSettingsSchema = z.strictObject({ dietitian_item_id: id.nullable() });

const cardId = z.string().trim().regex(UUID_TEXT, "must be a membership card");

export const billingBillMembershipSchema = z.strictObject({ card_id: cardId.nullable() });

export const billingMembershipSearchQuerySchema = z.strictObject({
  q: z.string().trim().min(2, "type at least 2 letters or digits").max(60),
});

export const billingMembershipDietitianSchema = z.strictObject({
  patient_id: id,
  note: z.string().trim().min(1, "can't be blank").max(500),
});

export const billingMembershipReverseSchema = z.strictObject({
  reason: z.string().trim().min(1, "can't be blank").max(500),
});

export const billingMembershipCardCreateSchema = z.strictObject({
  patient_id: id,
  plan_id: id,
  started_on: date.refine(realDate, "must be a date like 2026-10-01").nullable().optional(),
  consult_used: planCount.optional(),
  dietitian_used: planCount.optional(),
  reason: z.string().trim().min(1, "can't be blank").max(500),
});

export const billingMembershipCardEditSchema = z
  .strictObject({
    plan_id: id.optional(),
    consult_total: planCount.optional(),
    dietitian_total: planCount.optional(),
    consult_used: planCount.optional(),
    dietitian_used: planCount.optional(),
    started_on: date.refine(realDate, "must be a date like 2026-10-01").nullable().optional(),
    status: z.enum(["active", "cancelled"]).optional(),
    reason: z.string().trim().min(1, "can't be blank").max(500),
  })
  .refine(
    (body) => Object.keys(body).some((key) => key !== "reason"),
    "send at least one field to change",
  );

export const BILLING_FIELD_LABELS = {
  code: "Code",
  name: "Name",
  sort_order: "Order",
  group_id: "Group",
  subgroup_id: "Subgroup",
  is_active: "Active",
  sac_hsn: "SAC/HSN",
  rate_pct: "Rate %",
  base_price: "Price",
  unit: "Unit",
  allow_quantity: "Quantity can be more than 1",
  max_quantity: "Max quantity",
  tax_code_id: "Tax code",
  price_includes_tax: "Price includes tax",
  kind: "Kind",
  doctor_id: "Consultant",
  visit_type: "Visit type",
  follow_up_within_days: "Follow-up window (days)",
  test_catalog_id: "Catalogue test",
  reason: "Reason for the price change",
  label: "Label",
  color: "Colour",
  parent_code: "Parent category",
  payer_name: "Payer name",
  requires_ref: "Card number required",
  requires_referral: "Needs a referral",
  requires_referral_doc: "Needs the referral scanned",
  print_category_on_bill: "Print the category on the bill",
  allow_pay_later: "Pay later",
  pay_later_limit: "Pay later limit",
  approved_amount: "New limit",
  daily_cap: "Patients per day",
  scheme_code: "Category",
  min_age: "From age",
  max_age: "To age",
  gender: "Gender",
  requires_card: "Has a card",
  mode: "How it applies",
  priority: "Priority",
  service_item_id: "Item",
  valid_from: "From",
  valid_to: "To",
  changes: "Prices",
  end_date: "End date",
  rate: "Rate",
  bill_name: "Bill name",
  bill_code: "Bill code",
  discount_stacking: "When several discounts apply",
  max_codes_per_bill: "Most codes on one bill",
  gst_enabled: "Charge GST on bills",
  auto_add_consultation: "Add the consultation automatically",
  auto_add_lab_case_tests: "Add today's lab report tests automatically",
  bill_at_check_in: "Bill at check-in",
  gstin: "GSTIN",
  state_code: "State code",
  legal_name: "Legal name",
  bill_footer: "Bill footer",
  series: "Series",
  fy: "Financial year",
  prefix: "Prefix",
  number_width: "Digits",
  next_no: "Next number",
  q: "Search",
  date: "As of",
  fileName: "File name",
  limit: "Page size",
  offset: "Offset",
  page: "Page",
  page_size: "Page size",
  activeOnly: "Active only",
  schemeCode: "Category",
  doctorId: "Doctor",
  patient_pays: "Patient pays",
  patient_value: "Value",
  remainder: "The rest goes to",
  visit_types: "Visit types",
  method: "Automatic or code",
  value: "Value",
  max_discount: "Largest discount",
  group_ids: "Groups",
  subgroup_ids: "Subgroups",
  service_item_ids: "Items",
  doctor_ids: "Doctors",
  scheme_codes: "Categories",
  max_uses_total: "Total uses",
  max_uses_per_patient: "Uses per patient",
  max_uses_per_day: "Uses per day",
  max_uses_per_doctor_per_day: "Uses per doctor per day",
  applies_per: "Applies per",
  stackable: "Stackable",
  applies_on_scheme_rate: "Also on payment-rule lines",
  excludes_outsourced: "Not on outsourced tests",
  requires_all_items: "Package",
  allowed_roles: "Roles",
  fee: "Fee",
  from_code: "Sub-category to copy",
  sub_categories: "Sub-categories",
  from_scheme_code: "Copy from",
  to_scheme_code: "Copy to",
};

const choice = (values) =>
  z.enum(values, { message: `must be one of: ${values.join(", ")}` }).optional();

const importSearch = z.string().max(SEARCH_MAX).optional();

const importRowId = z.union([
  z
    .number()
    .int("must be row ids")
    .positive("must be row ids")
    .max(Number.MAX_SAFE_INTEGER, "must be row ids"),
  z
    .string()
    .trim()
    .regex(/^[1-9]\d{0,15}$/, "must be row ids"),
]);

export const billingImportRowsQuerySchema = z.strictObject({
  status: choice(ROW_STATUSES),
  outcome: choice(OUTCOMES),
  sheet: choice(SHEET_NAMES),
  q: importSearch,
  page: z
    .string()
    .trim()
    .regex(/^[1-9]\d{0,8}$/, "must be a whole number, 1 or more")
    .optional(),
});

export const billingImportDecisionSchema = z
  .strictObject(
    {
      decision: z.enum(DECISIONS, { message: `must be one of: ${DECISIONS.join(", ")}` }),
      row_ids: z
        .array(importRowId, { error: "must be a list of row ids" })
        .min(1, "list is empty: choose the rows to decide")
        .max(DECIDE_AT_ONCE, `can be at most ${DECIDE_AT_ONCE} at once; use the filter`)
        .optional(),
      filter: z
        .strictObject(
          { sheet: choice(SHEET_NAMES), q: importSearch },
          objectOnly('must be an object like { "sheet": "Items" }'),
        )
        .optional(),
    },
    objectOnly("Send the decision as an object"),
  )
  .refine(
    (input) => (input.row_ids === undefined) !== (input.filter === undefined),
    "Send either row_ids or a filter, not both",
  );

export const BILLING_IMPORT_LABELS = {
  ...BILLING_FIELD_LABELS,
  status: "Status",
  outcome: "Outcome",
  sheet: "Sheet",
  q: "Search",
  page: "Page",
  decision: "Decision",
  row_ids: "Rows",
  filter: "Filter",
};

export const BILLING_SCHEMAS = {
  billingGroupCreateSchema,
  billingGroupUpdateSchema,
  billingSubgroupCreateSchema,
  billingSubgroupUpdateSchema,
  billingActiveSchema,
  billingTaxCodeCreateSchema,
  billingTaxCodeUpdateSchema,
  billingItemCreateSchema,
  billingItemUpdateSchema,
  billingCategoryCopySchema,
  billingCategoryCreateSchema,
  billingCategoryUpdateSchema,
  billingCategoryRuleCreateSchema,
  billingCategoryRuleUpdateSchema,
  billingCategoryRateSaveSchema,
  billingCategoryRateDeleteQuerySchema,
  billingSettingsUpdateSchema,
  billingSeriesSaveSchema,
  billingItemListQuerySchema,
  billingListQuerySchema,
  billingRateGridQuerySchema,
  billingPriceListQuerySchema,
  billingPriceListSaveSchema,
  billingPriceListRenewSchema,
  billingImportFileQuerySchema,
  billingImportHistoryQuerySchema,
};

const uuid = z.string().trim().regex(UUID_TEXT, "must be an id");
const optionalUuid = z.union([uuid, z.null(), blank]);
const count = z.union([
  z.number().int("must be a whole number").min(1, "must be 1 or more").max(INT_MAX, TOO_BIG),
  z
    .string()
    .trim()
    .regex(/^[1-9]\d*$/, { message: "must be a whole number, 1 or more", abort: true })
    .refine(withinInt, TOO_BIG),
]);
const reason = z.string().trim().min(1, "can't be blank").max(BILL_TEXT_MAX);
const requestReason = z.string().trim().min(1, "can't be blank").max(REQUEST_TEXT_MAX);
const REQUEST_KINDS = Object.keys(REQUEST_KIND_LABELS);
const shiftNote = z.string().trim().max(SHIFT_NOTE_MAX);
const realDateText = date.refine(realDate, "must be a date like 2026-10-01");
const cardNumber = z.union([z.string().trim().max(SEALED_MAX), z.null()]);

const DESK_SETS_NO_PRICE =
  "can't be sent from the billing desk — the admin sets prices and bill names";

const noPrice = (fields) =>
  Object.fromEntries(
    fields.map((key) => [key, z.undefined({ error: DESK_SETS_NO_PRICE }).optional()]),
  );

const DESK_PRICE_FIELDS = [
  "price",
  "rate",
  "base_price",
  "mrp",
  "bill_name",
  "bill_code",
  "discount",
  "discount_amount",
  "discount_value",
];

const NO_PRICE = noPrice(DESK_PRICE_FIELDS);
const NO_PRICE_OR_AMOUNT = noPrice([...DESK_PRICE_FIELDS, "amount"]);

const deskObject = (fields, message) => z.strictObject({ ...NO_PRICE, ...fields }, message);

export const billingDraftOpenSchema = deskObject({}, objectOnly("Send the request as an object"));

const DESK_LINE_SOURCES = LINE_SOURCES.filter(
  (source) => source !== "lab_case" && source !== "ordered",
);

export const billingReportScanSchema = deskObject(
  {
    base64: z.string().min(1, "Choose a file to upload"),
    mediaType: z.enum(["application/pdf", "image/jpeg", "image/png", "image/webp"], {
      message: "Upload the bill as a PDF or a photo (JPG, PNG or WebP)",
    }),
    fileName: z.string().trim().min(1, "The file needs a name").max(200),
  },
  objectOnly("Send the report as an object"),
);

export const billingLineAddSchema = deskObject(
  {
    item_id: id,
    quantity: count.optional(),
    source: z
      .enum(DESK_LINE_SOURCES, { message: `must be one of: ${DESK_LINE_SOURCES.join(", ")}` })
      .optional(),
    lab_order_id: optionalUuid.optional(),
    doctor_id: z.union([id, z.null()]).optional(),
    repeat_request_id: optionalUuid.optional(),
    bill_again: z.boolean().optional(),
    agreed_rate: numberValue.optional(),
    free_reason: reason.optional(),
  },
  objectOnly("Send the line as an object, like { item_id: 12 }"),
);

export const billingLineQuantitySchema = deskObject({ quantity: count });

export const billingManualDiscountSchema = deskObject(
  {
    kind: z.enum(["percent", "flat"], { message: "must be percent or flat" }).optional(),
    value: z.union([numberValue, z.null(), z.literal("")]).optional(),
    reason: z.union([reason, z.null(), z.literal("")]).optional(),
  },
  objectOnly('Send the discount as an object, like { kind: "percent", value: 10 }'),
);

const finalDiscountKind = z.enum(["percent", "flat"], { message: "must be percent or flat" });

const finalDiscountItem = z.strictObject({
  kind: finalDiscountKind,
  value: numberValue,
  line_id: optionalUuid.optional(),
  package_item_id: z.union([id, z.null()]).optional(),
});

export const billingFinalDiscountSchema = deskObject(
  {
    kind: finalDiscountKind.optional(),
    value: numberValue.optional(),
    items: z.array(finalDiscountItem).min(1).max(100).optional(),
    reason: z.union([reason, z.null(), z.literal("")]).optional(),
    line_id: optionalUuid.optional(),
    package_item_id: z.union([id, z.null()]).optional(),
    payback: z.enum(PAYBACK_MODES).optional(),
    reference: z.union([z.string().trim().max(PAYMENT_REFERENCE_MAX), z.null()]).optional(),
  },
  objectOnly('Send the discount as an object, like { kind: "percent", value: 10 }'),
).superRefine((body, issues) => {
  if (body.items) return;
  if (body.kind === undefined) {
    issues.addIssue({ code: "custom", path: ["kind"], message: "must be percent or flat" });
  }
  if (body.value === undefined) {
    issues.addIssue({ code: "custom", path: ["value"], message: "must be a number" });
  }
});

export const billingLinePriceSchema = deskObject({
  agreed_rate: numberValue,
  reason: z.string().trim().min(1).max(BILL_TEXT_MAX),
});

export const orderedServiceAddSchema = z.strictObject({
  item_id: id,
  agreed_rate: numberValue.optional(),
});

export const orderedServiceOtherSchema = z.strictObject({
  name: z.string().trim().min(2, "Type the procedure's name").max(100),
  agreed_rate: numberValue.optional(),
});

export const orderedServiceRemoveSchema = z.strictObject({
  reason: z.string().trim().min(1).max(BILL_TEXT_MAX),
});

export const orderedServiceChoicesQuerySchema = z.strictObject({
  q: z.string().trim().max(100).optional(),
});

export const billingLineRemoveSchema = deskObject({
  reason: z.string().trim().max(BILL_TEXT_MAX).optional(),
  cancel_reason: z.enum(ORDERING_CANCEL_REASON_VALUES).optional(),
});

export const billingDraftDeleteSchema = deskObject({
  reason: z.string().trim().max(BILL_TEXT_MAX).optional(),
});

export const billingCodeAddSchema = deskObject({ code });

export const billingCategorySetSchema = deskObject({
  category: z.union([code, z.null(), blank]).optional(),
  scheme_ref: cardNumber.optional(),
  referral_no: cardNumber.optional(),
  referral_doc_id: z.union([id, z.null()]).optional(),
}).refine(
  (body) => Object.keys(body).length > 0,
  "send the category, card number, referral number or referral scan to change",
);

export const billingPaymentModeSchema = deskObject({
  mode: z.string().trim().min(1).max(10),
  reference: z.union([z.string().trim().max(60), z.null()]).optional(),
  upi_app: z.enum(UPI_APPS).nullish(),
  reason: z.string().trim().min(1).max(300),
});

export const billingAccountMoveSchema = deskObject({
  version: whole,
  staff_id: id,
  payment_ids: z.array(z.string().trim().min(1).max(60)).max(200),
  reason,
});

export const billingConsultantSetSchema = deskObject({
  consultant_id: id,
});

export const billingFinaliseSchema = deskObject({
  version: whole,
  pay_later: flag.optional(),
});

export const billingCancelSchema = deskObject({ reason });

export const billingEditVersionSchema = deskObject({ version: whole });

const paymentAmount = z.union([
  z
    .number()
    .positive("must be more than zero")
    .refine(twoDecimals, "can have at most 2 decimals (paise)")
    .refine(withinMoney, TOO_MUCH),
  z
    .string()
    .trim()
    .regex(MONEY_TEXT, { message: "must be an amount like 1200 or 1200.50", abort: true })
    .refine((v) => Number(v) > 0, "must be more than zero")
    .refine(withinMoney, TOO_MUCH),
]);

const paymentEntry = (modes) =>
  z.strictObject(
    {
      mode: z.enum(modes, { message: `must be one of: ${modes.join(", ")}` }),
      amount: paymentAmount,
      reference: z.union([z.string().trim().max(PAYMENT_REFERENCE_MAX), z.null()]).optional(),
      upi_app: z.enum(UPI_APPS).nullish(),
      ...NO_PRICE,
    },
    objectOnly('must be a payment, like { mode: "cash", amount: 500 }'),
  );

const takenPayment = paymentEntry([...NEW_TAKE_MODES, DEPOSIT_MODE, PREPAID_MODE]);

const paidOutPayment = paymentEntry([...TAKE_MODES, HEALTHRAY_MODE, PREPAID_MODE]);

export const billingDepositReceiveSchema = z.strictObject(
  {
    mode: z.enum(NEW_TAKE_MODES, { message: `must be one of: ${NEW_TAKE_MODES.join(", ")}` }),
    amount: paymentAmount,
    reference: z.union([z.string().trim().max(PAYMENT_REFERENCE_MAX), z.null()]).optional(),
    upi_app: z.enum(UPI_APPS).nullish(),
    note: z.union([z.string().trim().max(300), z.null()]).optional(),
  },
  objectOnly('must be a deposit, like { mode: "cash", amount: 2000 }'),
);

const depositText = (label, max) =>
  z
    .string({ error: label })
    .trim()
    .min(1, label)
    .max(max, `${label} — keep it under ${max} letters`);

export const billingDepositConsentSchema = z.strictObject(
  {
    base64: z.string().min(1, "Choose the photo of the signed consent"),
    mediaType: z.enum(["application/pdf", "image/jpeg", "image/png", "image/webp"], {
      message: "Upload the signed consent as a photo (JPG, PNG or WebP) or a PDF",
    }),
    fileName: z.string().trim().min(1, "The file needs a name").max(200),
  },
  objectOnly("Send the consent as an object"),
);

export const billingDepositTransferSchema = z.strictObject(
  {
    to_patient_id: z.coerce.number().int().positive("Choose the patient to move the deposit to"),
    amount: paymentAmount,
    relationship: depositText("Say how the two patients are related", 60),
    reason: depositText("Say why the deposit is being moved", 300),
    consent_document_id: z.coerce
      .number()
      .int()
      .positive("Upload the depositor's signed consent first"),
  },
  objectOnly("Send the transfer as an object"),
);

export const billingDepositIpdSchema = z.strictObject(
  {
    amount: paymentAmount,
    ipd_number: depositText("Enter the HealthRay IP / admission number", 40),
    reason: depositText("Say why the deposit is moved to IPD", 300),
  },
  objectOnly("Send the IPD transfer as an object"),
);

export const billingDepositRefundRequestSchema = z.strictObject(
  {
    amount: paymentAmount,
    mode: z.enum(PAYMENT_MODES, { message: `must be one of: ${PAYMENT_MODES.join(", ")}` }),
    reason: depositText("Say why the deposit is being paid back", 300),
  },
  objectOnly("Send the refund request as an object"),
);

export const billingDepositPayOutSchema = z.strictObject(
  {
    reference: z.union([z.string().trim().max(PAYMENT_REFERENCE_MAX), z.null()]).optional(),
  },
  objectOnly("Send the pay-out as an object"),
);

export const billingDepositVoidSchema = z.strictObject(
  {
    reason: depositText("Say why this receipt is being voided", 300),
  },
  objectOnly("Send the void as an object"),
);

export const billingClearHealthraySchema = deskObject(
  {
    version: whole,
    paid_via: z.string().trim().max(10).optional(),
    reference: z.union([z.string().trim().max(60), z.null()]).optional(),
    upi_app: z.enum(UPI_APPS).nullish(),
    splits: z
      .array(
        z.strictObject(
          {
            paid_via: z.string().trim().max(10),
            amount: paymentAmount,
            reference: z.union([z.string().trim().max(60), z.null()]).optional(),
            upi_app: z.enum(UPI_APPS).nullish(),
          },
          objectOnly('must be a part of the split, like { paid_via: "cash", amount: 500 }'),
        ),
        { error: "must be a list of split parts" },
      )
      .max(PAYMENTS_AT_ONCE, `can be at most ${PAYMENTS_AT_ONCE} parts`)
      .optional(),
  },
  objectOnly("Send the bill's version as an object"),
);

export const billingPaymentsTakeSchema = z.strictObject(
  {
    version: whole,
    payments: z
      .array(takenPayment, { error: "must be a list of payments" })
      .min(1, "list is empty: enter the payment being taken")
      .max(PAYMENTS_AT_ONCE, `can be at most ${PAYMENTS_AT_ONCE} at once`),
    ...NO_PRICE,
  },
  objectOnly("Send the payment as an object"),
);

export const billingPayAndFinaliseSchema = z.strictObject(
  {
    version: whole,
    pay_later: flag.optional(),
    payments: z
      .array(takenPayment, { error: "must be a list of payments" })
      .min(1, "list is empty: enter the payment being taken")
      .max(PAYMENTS_AT_ONCE, `can be at most ${PAYMENTS_AT_ONCE} at once`),
    ...NO_PRICE,
  },
  objectOnly("Send the payment as an object"),
);

export const billingItemSearchQuerySchema = z.strictObject({
  q: z.string().max(100).optional(),
  limit: count.optional(),
  visit_id: uuid.optional(),
  category: z.string().trim().max(60).optional(),
  doctor_id: count.optional(),
});

export const billingEstimateItemsQuerySchema = z.strictObject({
  q: z.string().max(100).optional(),
  category: z.string().trim().max(60).optional(),
  offset: z.coerce.number().int().min(0).max(100000).optional(),
});

export const billingPatientSearchQuerySchema = z.strictObject({
  q: z.string().trim().min(3, "Type at least 3 characters to search").max(60),
});

export const billingConsultationSuggestionQuerySchema = z.strictObject({
  bill_id: uuid,
});

export const billingLabCaseTestsQuerySchema = z.strictObject({
  bill_id: uuid,
});

export const billingPaidAtReceptionQuerySchema = z.strictObject({
  visit_id: uuid,
});

export const billingLabCaseLinesAddSchema = deskObject(
  {
    item_ids: z
      .array(id, { error: "must be a list of items" })
      .min(1, "list is empty: choose a test to add")
      .max(50, "can be at most 50 at once"),
  },
  objectOnly("Send the tests as an object, like { item_ids: [12] }"),
);

export const billingDuesQuerySchema = z.strictObject({
  patient_id: id.optional(),
  from: realDateText.optional(),
  to: realDateText.optional(),
  limit: count.optional(),
});

export const billingDepositHoldersQuerySchema = z.strictObject({
  q: z.string().trim().max(100, "must be under 100 letters").optional(),
  page: count.optional(),
});

export const billingDeskDuesQuerySchema = z.strictObject({
  all: z.enum(YES_NO, { message: "must be yes or no" }).optional(),
  show: z.enum(["due", "pay_later"], { message: "must be due or pay_later" }).optional(),
  q: z.string().trim().max(100, "must be under 100 letters").optional(),
});

export const billingRefundBoardQuerySchema = z
  .strictObject({
    from: realDateText.optional(),
    to: realDateText.optional(),
    q: z.string().trim().max(100, "keep it under 100 letters").optional(),
    limit: count.optional(),
  })
  .refine(
    (query) => !(query.from && query.to && query.from > query.to),
    "the start date is after the end date",
  );

export const billingReceiptQuerySchema = z
  .strictObject({
    payment_id: uuid.optional(),
    receipt_no: z.string().trim().min(1, "can't be blank").max(SEALED_MAX).optional(),
    token: z.string().optional(),
  })
  .refine(
    (query) => !(query.payment_id && query.receipt_no),
    "ask for the payment or the receipt number, not both",
  );

export const billingShiftSkipCloseSchema = deskObject(
  {},
  objectOnly("Send the request as an object"),
);

export const billingShiftOpenSchema = deskObject({
  opening_cash: z.union([money, z.null(), blank]).optional(),
});

const noteCount = z.union([
  z.number().int("must be a whole number").min(0).max(100000),
  z
    .string()
    .trim()
    .regex(/^\d{0,6}$/, "must be a whole number"),
]);

const denominations = z
  .strictObject({
    500: noteCount.optional(),
    200: noteCount.optional(),
    100: noteCount.optional(),
    50: noteCount.optional(),
    20: noteCount.optional(),
    10: noteCount.optional(),
    coins: z.union([money, blank]).optional(),
  })
  .nullable()
  .optional();

export const billingShiftCloseSchema = deskObject({
  counted_cash: z.union([money, z.null()]).optional(),
  counted_card: z.union([money, z.null()]).optional(),
  counted_upi: z.union([money, z.null()]).optional(),
  denominations,
  note: z.union([shiftNote, z.null()]).optional(),
}).refine(
  (body) => (body.counted_cash !== undefined && body.counted_cash !== null) || body.denominations,
  { message: "Enter the counted cash", path: ["counted_cash"] },
);

export const billingShiftAdminCloseSchema = deskObject({
  counted_cash: z.union([money, z.null()]).optional(),
  counted_card: z.union([money, z.null()]).optional(),
  counted_upi: z.union([money, z.null()]).optional(),
  denominations,
  not_counted: z.boolean().optional(),
  note: z.union([shiftNote, z.null()]).optional(),
}).refine(
  (body) =>
    body.not_counted === true ||
    (body.counted_cash !== undefined && body.counted_cash !== null) ||
    body.denominations,
  { message: "Enter the counted cash, or close it as not counted", path: ["counted_cash"] },
);

const shiftFilters = {
  from: realDateText.optional(),
  to: realDateText.optional(),
  status: z
    .enum(SHIFT_STATUSES, { message: `must be one of: ${SHIFT_STATUSES.join(", ")}` })
    .optional(),
  limit: count.optional(),
};

export const billingMyShiftsQuerySchema = z.strictObject({ ...shiftFilters });

export const billingShiftListQuerySchema = z.strictObject({
  user_id: id.optional(),
  ...shiftFilters,
});

export const billingNewItemRequestSchema = z.strictObject(
  {
    proposed_name: name,
    proposed_group: text(REQUEST_TEXT_MAX).optional(),
    reason: requestReason,
    visit_id: optionalUuid.optional(),
    bill_id: optionalUuid.optional(),
    ...NO_PRICE_OR_AMOUNT,
  },
  objectOnly("Send the request as an object"),
);

export const billingRepeatRequestSchema = z.strictObject(
  {
    service_item_id: id,
    visit_id: uuid,
    bill_id: optionalUuid.optional(),
    reason: requestReason,
    ...NO_PRICE_OR_AMOUNT,
  },
  objectOnly("Send the request as an object"),
);

export const billingCreditLimitRequestSchema = z.strictObject(
  { amount: paymentAmount, reason: requestReason, bill_id: optionalUuid.optional() },
  objectOnly("Send the request as an object"),
);

export const billingExtraLimitRemoveSchema = z.strictObject(
  { note: requestReason },
  objectOnly("Send the request as an object"),
);

export const billingRequestListQuerySchema = z.strictObject({
  status: z
    .union([
      z.enum(REQUEST_STATUSES, { message: `must be from: ${REQUEST_STATUSES.join(", ")}` }),
      z
        .array(
          z.enum(REQUEST_STATUSES, { message: `must be from: ${REQUEST_STATUSES.join(", ")}` }),
        )
        .min(1)
        .max(REQUEST_STATUSES.length),
    ])
    .optional(),
  kind: z
    .enum(REQUEST_KINDS, { message: `must be one of: ${REQUEST_KINDS.join(", ")}` })
    .optional(),
  visit_id: uuid.optional(),
  limit: count.optional(),
});

const SEARCH_REQUEST_KINDS = REQUEST_KINDS.filter((k) => k !== "test_cancel");

export const billingRequestSearchQuerySchema = z.strictObject({
  status: z
    .enum(REQUEST_STATUSES, { message: `must be from: ${REQUEST_STATUSES.join(", ")}` })
    .optional(),
  kind: z
    .enum(SEARCH_REQUEST_KINDS, { message: `must be one of: ${SEARCH_REQUEST_KINDS.join(", ")}` })
    .optional(),
  from: fromDate.optional(),
  to: fromDate.optional(),
  q: z.string().trim().max(100, "must be under 100 letters").optional(),
  page: count.optional(),
  limit: count.optional(),
});

const refundMode = z.enum(REFUND_MODES, {
  message: `must be one of: ${REFUND_MODES.join(", ")}`,
});

export const billingRequestApproveSchema = z.strictObject(
  {
    note: text(REQUEST_TEXT_MAX).optional(),
    approved_mode: refundMode.optional(),
    mode_reason: z.union([text(REQUEST_TEXT_MAX), z.null()]).optional(),
    approved_amount: paymentAmount.optional(),
    item: z
      .strictObject({
        name: itemFields.name.optional(),
        code: itemFields.code,
        subgroup_id: itemFields.subgroup_id,
        base_price: itemFields.base_price,
        kind: itemFields.kind,
        unit: itemFields.unit.optional(),
        allow_quantity: itemFields.allow_quantity.optional(),
        max_quantity: itemFields.max_quantity.optional(),
        tax_code_id: itemFields.tax_code_id.optional(),
        price_includes_tax: itemFields.price_includes_tax.optional(),
        doctor_id: itemFields.doctor_id.optional(),
        visit_type: itemFields.visit_type.optional(),
        test_catalog_id: itemFields.test_catalog_id.optional(),
      })
      .optional(),
  },
  objectOnly("Send the answer as an object"),
);

export const billingRequestRejectSchema = z.strictObject(
  { note: requestReason },
  objectOnly("Send the answer as an object"),
);

const refundQuantity = z.union([
  z.number().positive("must be more than 0").max(999999.99).refine(twoDecimals, {
    message: "can have at most 2 decimals",
  }),
  z
    .string()
    .trim()
    .regex(MONEY_TEXT, { message: "must be a number like 1 or 0.5", abort: true })
    .refine((v) => Number(v) > 0, "must be more than 0"),
  z.null(),
]);

const refundLine = z.strictObject(
  { line_id: uuid, quantity: refundQuantity.optional() },
  objectOnly('must be a line, like { line_id: "…", quantity: 1 }'),
);

const refundChoice = {
  bill_id: uuid,
  whole_bill: z.literal(true, { message: "must be true, or leave it out" }).optional(),
  lines: z
    .array(refundLine, { error: "must be a list of lines" })
    .min(1, "list is empty: choose the lines to refund, or the whole bill")
    .max(REFUND_LINES_MAX, `can be at most ${REFUND_LINES_MAX} at once`)
    .optional(),
};

const oneChoice = (body) => Boolean(body.whole_bill) !== Boolean(body.lines);
const ONE_CHOICE = "choose the whole bill or the lines to refund, not both";

export const billingRefundPreviewSchema = z
  .strictObject(
    { ...NO_PRICE_OR_AMOUNT, ...refundChoice, mode: refundMode.optional() },
    objectOnly("Send the refund as an object"),
  )
  .refine(oneChoice, ONE_CHOICE);

export const billingRefundRequestSchema = z
  .strictObject(
    {
      ...NO_PRICE_OR_AMOUNT,
      ...refundChoice,
      reason_code: z.enum(REFUND_REASON_VALUES, {
        error: (issue) =>
          issue.input === undefined
            ? "is required: choose why the money is going back"
            : `must be one of: ${REFUND_REASON_VALUES.join(", ")}`,
      }),
      note: z.union([text(REQUEST_TEXT_MAX), z.null()]).optional(),
      requested_mode: refundMode.optional(),
    },
    objectOnly("Send the refund request as an object"),
  )
  .refine(oneChoice, ONE_CHOICE)
  .refine(
    (body) => body.reason_code !== NOTE_REQUIRED_REFUND_REASON || Boolean(body.note?.trim()),
    { message: "write the reason when you choose Other", path: ["note"] },
  );

export const billingEditSaveSchema = deskObject({
  version: whole,
  reason,
  refund_lines: z
    .array(uuid, { error: "must be a list of lines" })
    .max(REFUND_LINES_MAX, `can be at most ${REFUND_LINES_MAX} at once`)
    .optional(),
  refund_mode: refundMode.optional(),
});

export const billingPayOutSchema = z.strictObject(
  {
    version: whole,
    payments: z
      .array(paidOutPayment, { error: "must be a list of refunds" })
      .min(1, "list is empty: enter the money being paid back")
      .max(PAYMENTS_AT_ONCE, `can be at most ${PAYMENTS_AT_ONCE} at once`),
    ...NO_PRICE,
  },
  objectOnly("Send the pay-out as an object"),
);

export const billingRefundModeSchema = z.strictObject(
  {
    version: whole,
    mode: refundMode,
    payment_id: uuid.optional(),
    reference: z.union([z.string().trim().max(60), z.null()]).optional(),
    reason: z.string().trim().min(5, "say why the refund method is changing").max(300),
  },
  objectOnly("Send the refund method as an object"),
);

export const billingRefundPayerSchema = z.strictObject(
  {
    version: whole,
    payment_id: uuid,
    paid_by: z.number().int("must be a staff member").positive("must be a staff member"),
    reason: z.string().trim().min(5, "say why the person who paid back is changing").max(300),
  },
  objectOnly("Send the person who paid back as an object"),
);

export const billingRefundRevertSchema = z.strictObject(
  {
    version: whole,
    reason: z.string().trim().min(5, "say why this is being reverted").max(300),
    money_held: z.boolean().optional(),
  },
  objectOnly("Send the revert as an object"),
);

export const billingRefundReceiptQuerySchema = z.strictObject({
  payment_id: uuid.optional(),
  token: z.string().optional(),
});

export const billingPdfQuerySchema = z.strictObject({ token: z.string().optional() });

export const BILLING_DESK_LABELS = {
  ...BILLING_FIELD_LABELS,
  base64: "Report file",
  mediaType: "File type",
  fileName: "File name",
  item_id: "Item",
  item_ids: "Tests",
  quantity: "Quantity",
  source: "Line source",
  lab_order_id: "Test order",
  repeat_request_id: "Approval",
  bill_again: "Bill again",
  category: "Category",
  consultant_id: "Consultant",
  scheme_ref: "Card number",
  referral_no: "Referral number",
  referral_doc_id: "Referral scan",
  version: "Version",
  pay_later: "Pay later",
  reason: "Reason",
  plan_id: "Plan",
  consult_total: "Total consultations",
  dietitian_total: "Total dietitian visits",
  consult_used: "Consultations used",
  dietitian_used: "Dietitian visits used",
  started_on: "Member since",
  payments: "Payment",
  amount: "The amount taken",
  reference: "Reference",
  counted_cash: "Counted cash",
  counted_card: "Card total",
  counted_upi: "UPI total",
  denominations: "Note count",
  not_counted: "Not counted",
  opening_cash: "Opening cash",
  note: "Note",
  status: "Status",
  user_id: "Desk",
  patient_id: "Patient",
  visit_id: "Visit",
  bill_id: "Bill",
  service_item_id: "Item",
  proposed_name: "Name",
  proposed_group: "Group hint",
  from: "From",
  to: "To",
  payment_id: "Payment",
  receipt_no: "Receipt number",
  whole_bill: "Whole bill",
  lines: "Lines",
  line_id: "Line",
  reason_code: "Reason",
  requested_mode: "Refund mode",
  approved_mode: "Refund mode",
  mode_reason: "Why another mode",
  mode: "Refund mode",
  item: "Item",
  price: "Price",
  rate: "Rate",
  base_price: "Price",
  mrp: "Price",
  bill_name: "Bill name",
  bill_code: "Bill code",
  discount: "Discount",
  discount_amount: "Discount",
  discount_value: "Discount",
};

const claimNote = z.string().trim().max(CLAIM_NOTE_MAX);

export const billingClaimsListQuerySchema = z.strictObject({
  from: z.union([realDateText, blank]).optional(),
  to: z.union([realDateText, blank]).optional(),
  category: z.string().trim().max(CLAIM_FILTER_MAX).optional(),
  doctor_id: z.union([id, blank]).optional(),
  payer: z.string().trim().max(CLAIM_FILTER_MAX).optional(),
  reference: z.string().trim().max(CLAIM_REFERENCE_MAX).optional(),
});

export const billingClaimsClearSchema = z.strictObject(
  {
    bill_ids: z
      .array(uuid, { error: "must be a list of bills" })
      .min(1, "list is empty: choose the bills to clear")
      .max(CLAIM_BILLS_AT_ONCE, `can be at most ${CLAIM_BILLS_AT_ONCE} at once`),
    received_on: realDateText,
    reference: z.string().trim().min(1, "can't be blank").max(CLAIM_REFERENCE_MAX),
    amount: paymentAmount,
    note: z.union([claimNote, z.null()]).optional(),
  },
  objectOnly("Send the payment as an object"),
);

export const billingClaimsUndoSchema = z.strictObject(
  { reason: z.string().trim().min(1, "can't be blank").max(CLAIM_NOTE_MAX) },
  objectOnly("Send the reason as an object"),
);

export const billingDuesRegisterQuerySchema = z.strictObject({
  q: z.string().trim().max(100).optional(),
  from: z.union([realDateText, blank]).optional(),
  to: z.union([realDateText, blank]).optional(),
  age: z.union([z.enum(DUE_AGES.map((a) => a.key)), blank]).optional(),
  category: z.string().trim().max(40).optional(),
  sub_category: z.string().trim().max(40).optional(),
  min: z.string().trim().max(20).optional(),
  max: z.string().trim().max(20).optional(),
  pay_later: z.union([z.enum(YES_NO), blank]).optional(),
  sort: z.union([z.enum(DUE_SORTS.map((s) => s.key)), blank]).optional(),
  page: z.union([count, blank]).optional(),
  page_size: z.union([count, blank]).optional(),
});

export const billingMembershipRegisterQuerySchema = z.strictObject({
  q: z.string().trim().max(60).optional(),
  status: z.union([z.enum(MEMBERSHIP_CARD_STATUSES.map((s) => s.key)), blank]).optional(),
  appointments: z
    .union([z.enum(MEMBERSHIP_APPOINTMENT_FILTERS.map((a) => a.key)), blank])
    .optional(),
  sort: z.union([z.enum(MEMBERSHIP_SORTS.map((s) => s.key)), blank]).optional(),
  page: z.union([count, blank]).optional(),
  page_size: z.union([count, blank]).optional(),
});

export const BILLING_MEMBERSHIP_REGISTER_LABELS = {
  q: "Search",
  status: "Card status",
  appointments: "Appointments",
  sort: "Sort",
  page: "Page",
  page_size: "Page size",
};

export const BILLING_DUES_LABELS = {
  q: "Search",
  from: "From",
  to: "To",
  age: "Age",
  category: "Category",
  sub_category: "Sub-category",
  min: "The smallest amount due",
  max: "The largest amount due",
  pay_later: "Pay later",
  sort: "Sort",
  page: "Page",
  page_size: "Page size",
};

const choiceOf = (list) => z.union([z.enum(list.map((o) => o.value)), blank]).optional();
const auditCode = z.string().trim().max(40).optional();
const auditTime = z
  .union([z.string().trim().regex(TIME_TEXT, "must be a time like 09:30"), blank])
  .optional();
const auditDate = z.union([realDateText, blank]).optional();
const auditMoney = z.string().trim().max(20).optional();
const auditId = z.union([count, blank]).optional();
const auditList = z.string().trim().max(2000).optional();

const AUDIT_COMMON = {
  q: z.string().trim().max(AUDIT_SEARCH_MAX).optional(),
  from: auditDate,
  to: auditDate,
  from_time: auditTime,
  to_time: auditTime,
  group: auditCode,
  document: choiceOf(AUDIT_DOCUMENTS),
  status: choiceOf(AUDIT_STATUSES),
  category: auditCode,
  sub_category: auditCode,
  min: auditMoney,
  max: auditMoney,
  page: auditId,
  page_size: auditId,
};

export const billingAuditBillsQuerySchema = z.strictObject({
  ...AUDIT_COMMON,
  kind: choiceOf(AUDIT_BILL_KINDS),
  payment: choiceOf(AUDIT_PAYMENT_STATES),
  consultant: auditId,
  created_by: auditId,
  finalised_by: auditId,
  payer: z.string().trim().max(120).optional(),
  claim: choiceOf(AUDIT_CLAIM_STATUSES),
  mode: choiceOf(AUDIT_PAYMENT_MODES),
  bill_no: z.string().trim().max(60).optional(),
  sort: choiceOf(AUDIT_BILL_SORTS),
});

export const billingAuditItemsQuerySchema = z.strictObject({
  ...AUDIT_COMMON,
  item: z.string().trim().max(AUDIT_SEARCH_MAX).optional(),
  kind: choiceOf(AUDIT_ITEM_KINDS),
  subgroup: auditCode,
  source: choiceOf(AUDIT_LINE_SOURCES),
  doctor: auditId,
  sort: choiceOf(AUDIT_ITEM_SORTS),
});

export const billingPatientSheetQuerySchema = billingAuditBillsQuerySchema
  .pick({
    q: true,
    from: true,
    to: true,
    from_time: true,
    to_time: true,
    sort: true,
    page: true,
    page_size: true,
  })
  .extend({
    category: auditList,
    sub_category: auditList,
    consultant: auditList,
    payment: auditList,
    mode: auditList,
    visit_type: auditList,
  });

export const BILLING_AUDIT_LABELS = {
  visit_type: "Visit type",
  q: "Search",
  item: "Item",
  from: "Start date",
  to: "End date",
  from_time: "Start time",
  to_time: "End time",
  kind: "Bill type",
  group: "Department",
  subgroup: "Sub-department",
  document: "Document",
  status: "Bill status",
  payment: "Payment status",
  category: "Category",
  sub_category: "Sub-category",
  consultant: "Doctor",
  doctor: "Doctor",
  created_by: "Created by",
  finalised_by: "Finalised by",
  payer: "Payer",
  claim: "Claim status",
  mode: "Payment mode",
  source: "Item source",
  bill_no: "Bill number",
  min: "The smallest amount",
  max: "The largest amount",
  sort: "Sort",
  page: "Page",
  page_size: "Rows per page",
};

export const BILLING_CLAIMS_LABELS = {
  from: "From",
  to: "To",
  category: "Sub-category",
  doctor_id: "Doctor",
  payer: "Payer",
  reference: "Reference",
  bill_ids: "Bills",
  received_on: "Date received",
  amount: "The amount received",
  note: "Note",
  reason: "Reason",
};

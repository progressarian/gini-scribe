import pool from "../../config/db.js";
import { writeAudit } from "./audit.js";
import { httpError, inTransaction } from "./transaction.js";
import { auditFields, cleanFlag, cleanMoney, hasField, INT_MAX, readNumber } from "./common.js";
import { optionalMoney } from "./payLaterCredit.js";
import { STACKING_MODES } from "../../../shared/billingVocab.js";
import {
  GSTIN_PATTERN as GSTIN_SHAPE,
  gstinCheckCharacter,
} from "../../../shared/pharmacyVocab.js";
import { masterRows } from "./masterCache.js";

export { STACKING_MODES };

export { gstinCheckCharacter };

export function cleanGstin(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw httpError(400, "GSTIN must be text");
  const gstin = value.trim().toUpperCase();
  if (!gstin) return null;
  if (!GSTIN_SHAPE.test(gstin)) {
    throw httpError(400, "GSTIN must be 15 characters, like 03ABCDE1234F1Z5");
  }
  if (gstinCheckCharacter(gstin.slice(0, 14)) !== gstin[14]) {
    throw httpError(
      400,
      "That GSTIN's last character doesn't match — check it for a typing mistake",
    );
  }
  return gstin;
}

function cleanStateCode(value) {
  if (value === undefined || value === null || value === "") return null;
  const code =
    typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
  if (!/^[0-9]{2}$/.test(code)) throw httpError(400, "State code must be 2 digits, like 03");
  return code;
}

function cleanText(value, label, max) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw httpError(400, `${label} must be text`);
  const text = value.trim();
  if (text.length > max) throw httpError(400, `${label} can be at most ${max} characters`);
  return text || null;
}

function cleanMaxCodes(value) {
  const max = readNumber(value, "Most codes on one bill must be a whole number, 1 or more");
  if (max === undefined) return null;
  if (!Number.isInteger(max) || max < 1 || max > INT_MAX) {
    throw httpError(400, "Most codes on one bill must be a whole number, 1 or more");
  }
  return max;
}

function cleanStacking(value) {
  if (!STACKING_MODES.includes(value)) {
    throw httpError(400, `Discount stacking must be one of: ${STACKING_MODES.join(", ")}`);
  }
  return value;
}

function cleanChargeType(value) {
  if (value !== "percent" && value !== "fixed") {
    throw httpError(400, "Choose a percentage or a fixed amount as the default charge");
  }
  return value;
}

function cleanChargeNumber(value, label, max) {
  const n = readNumber(value, `${label} must be a number`);
  if (n === undefined || n === null || !Number.isFinite(n) || n < 0 || n > max) {
    throw httpError(400, `${label} must be from 0 to ${max.toLocaleString("en-IN")}`);
  }
  if (Math.abs(Math.round(n * 100) - n * 100) > 1e-6) {
    throw httpError(400, `${label} can have at most 2 decimals`);
  }
  return Math.round(n * 100) / 100;
}

function cleanPayLaterLimit(value) {
  if (value === undefined || value === null || value === "") return null;
  return cleanMoney(value, "The pay later limit");
}

const CLEANERS = {
  discount_stacking: cleanStacking,
  allow_pay_later: (v) => cleanFlag(v, "Allow pay later"),
  pay_later_limit: cleanPayLaterLimit,
  max_codes_per_bill: cleanMaxCodes,
  gst_enabled: (v) => cleanFlag(v, "GST"),
  gstin: cleanGstin,
  state_code: cleanStateCode,
  legal_name: (v) => cleanText(v, "Legal name", 200),
  bill_footer: (v) => cleanText(v, "Bill footer", 1000),
  auto_add_consultation: (v) => cleanFlag(v, "Add the consultation automatically"),
  auto_add_lab_case_tests: (v) => cleanFlag(v, "Add today's lab report tests automatically"),
  bill_at_check_in: (v) => cleanFlag(v, "Bill at check-in"),
  cancel_charge_type: cleanChargeType,
  cancel_charge_pct: (v) => cleanChargeNumber(v, "The default percentage", 100),
  cancel_charge_amount: (v) => cleanChargeNumber(v, "The default fixed amount", 100000),
};

const COLUMNS = `discount_stacking, allow_pay_later, max_codes_per_bill, gst_enabled, gstin,
                 state_code, legal_name, bill_footer, auto_add_consultation,
                 auto_add_lab_case_tests, bill_at_check_in, cancel_charge_type, cancel_charge_pct::float8,
                 cancel_charge_amount::float8, ${optionalMoney("billing_settings", "pay_later_limit")}::float8 AS pay_later_limit, updated_at, updated_by`;

export async function getSettings(db = pool) {
  const rows = await masterRows(db, `SELECT ${COLUMNS} FROM billing_settings`);
  if (!rows.length) throw httpError(500, "Billing settings are missing");
  return rows[0];
}

export async function addsConsultation(db = pool) {
  const rows = await masterRows(db, "SELECT auto_add_consultation FROM billing_settings");
  return rows[0]?.auto_add_consultation === true;
}

export async function addsLabCaseTests(db = pool) {
  const rows = await masterRows(db, "SELECT auto_add_lab_case_tests FROM billing_settings");
  return rows[0]?.auto_add_lab_case_tests === true;
}

export async function billsAtCheckIn(db = pool) {
  const rows = await masterRows(db, "SELECT bill_at_check_in FROM billing_settings");
  return rows[0]?.bill_at_check_in === true;
}

export async function deskSettings(db = pool) {
  const { allow_pay_later, gst_enabled, max_codes_per_bill, bill_at_check_in } =
    await getSettings(db);
  return {
    allow_pay_later,
    bill_at_check_in,
    gst_enabled,
    max_codes_per_bill: max_codes_per_bill === null ? null : Number(max_codes_per_bill),
  };
}

export async function updateSettings(patch, ctx, db = pool) {
  const values = {};
  for (const key of Object.keys(CLEANERS)) {
    if (hasField(patch, key)) values[key] = CLEANERS[key](patch[key]);
  }
  if (!Object.keys(values).length) throw httpError(400, "Nothing to change");
  return inTransaction(async (client) => {
    const { rows } = await client.query(`SELECT ${COLUMNS} FROM billing_settings FOR UPDATE`);
    if (!rows.length) throw httpError(500, "Billing settings are missing");
    const before = rows[0];
    if (values.gstin && !("state_code" in values) && !before.state_code) {
      values.state_code = values.gstin.slice(0, 2);
    }
    const after = { ...before, ...values };
    if (after.gstin && after.state_code && after.gstin.slice(0, 2) !== after.state_code) {
      throw httpError(
        400,
        `The GSTIN starts with ${after.gstin.slice(0, 2)}, but the state code is ${after.state_code}; they must match`,
      );
    }
    if (after.gst_enabled) {
      const missing = [
        ["gstin", "GSTIN"],
        ["state_code", "state code"],
        ["legal_name", "legal name"],
      ]
        .filter(([key]) => !after[key])
        .map(([, label]) => label);
      if (missing.length) {
        const list = missing.join(", ");
        throw httpError(
          409,
          before.gst_enabled
            ? `GST is switched on, so the ${list} can't be cleared; switch GST off first`
            : `GST can't be switched on until the ${list} ${missing.length === 1 ? "is" : "are"} filled in`,
        );
      }
    }
    const keys = Object.keys(values).filter((k) => values[k] !== before[k]);
    if (!keys.length) return before;
    const { rows: saved } = await client.query(
      `UPDATE billing_settings
          SET ${keys.map((k, i) => `${k} = $${i + 1}`).join(", ")},
              updated_at = NOW(), updated_by = $${keys.length + 1}
        RETURNING ${COLUMNS}`,
      [...keys.map((k) => values[k]), ctx?.actorId ?? null],
    );
    await writeAudit(client, {
      entity: "billing_settings",
      entityId: "settings",
      action: "update",
      before,
      after: saved[0],
      ...auditFields(ctx),
    });
    return saved[0];
  }, db);
}

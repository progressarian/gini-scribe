// App offers — admin-managed discounts shown to patients in myhealthgenie
// (/settings/app-offers). Kept apart from billing discount_rules on purpose:
// these are patient-facing marketing offers ("20% off if you book 7+ days
// before your visit") applied to the app's approximate lab bill. Only the
// single best eligible offer applies — they never stack.
import pool from "../../config/db.js";
import { indiaToday } from "../billing/categoryResolver.js";

const COLUMNS = `id, title, description, banner_text, kind, value::float8 AS value, rule,
  min_days_before, max_days_before, applies_to, scheme_codes,
  valid_from::text AS valid_from, valid_to::text AS valid_to, priority, is_active,
  created_by, created_at, updated_at`;

const FIELDS = [
  "title",
  "description",
  "banner_text",
  "kind",
  "value",
  "rule",
  "min_days_before",
  "max_days_before",
  "scheme_codes",
  "valid_from",
  "valid_to",
  "priority",
  "is_active",
];

const httpError = (status, message) => Object.assign(new Error(message), { status });

export async function listOffers(db = pool) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM app_offers ORDER BY is_active DESC, priority DESC, id`,
  );
  return rows;
}

export async function activeOffers(db = pool, today = indiaToday()) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM app_offers
      WHERE is_active
        AND (valid_from IS NULL OR valid_from <= $1::date)
        AND (valid_to IS NULL OR valid_to >= $1::date)
      ORDER BY priority DESC, id`,
    [today],
  );
  return rows;
}

function checkDays(offer) {
  if (
    offer.min_days_before != null &&
    offer.max_days_before != null &&
    offer.min_days_before > offer.max_days_before
  ) {
    throw httpError(400, "'From' days must not be more than 'to' days");
  }
  if (offer.kind === "percent" && offer.value > 100) {
    throw httpError(400, "A percentage offer can be at most 100%");
  }
}

export async function createOffer(input, actorId, db = pool) {
  checkDays(input);
  const values = FIELDS.map((f) => input[f] ?? null);
  const { rows } = await db.query(
    `INSERT INTO app_offers (${FIELDS.join(", ")}, created_by)
     VALUES (${FIELDS.map((_, i) => `$${i + 1}`).join(", ")}, $${FIELDS.length + 1})
     RETURNING ${COLUMNS}`,
    [...values.map((v, i) => (FIELDS[i] === "is_active" ? v === true : v)), actorId ?? null],
  );
  return rows[0];
}

export async function updateOffer(id, input, db = pool) {
  const { rows: current } = await db.query(`SELECT ${COLUMNS} FROM app_offers WHERE id = $1`, [id]);
  if (!current.length) throw httpError(404, "Offer not found");
  const next = { ...current[0], ...input };
  checkDays(next);
  const set = FIELDS.filter((f) => f in input);
  if (!set.length) return current[0];
  const { rows } = await db.query(
    `UPDATE app_offers
        SET ${set.map((f, i) => `${f} = $${i + 2}`).join(", ")}, updated_at = NOW()
      WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, ...set.map((f) => input[f] ?? null)],
  );
  return rows[0];
}

export async function deleteOffer(id, db = pool) {
  const { rowCount } = await db.query(`DELETE FROM app_offers WHERE id = $1`, [id]);
  if (!rowCount) throw httpError(404, "Offer not found");
}

const utcDay = (iso) => {
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};

export function daysBetween(fromIso, toIso) {
  if (!fromIso || !toIso) return null;
  return Math.round((utcDay(toIso) - utcDay(fromIso)) / 86400000);
}

export function offerEligible(offer, { daysBefore, schemeCode }) {
  if (offer.scheme_codes?.length && !offer.scheme_codes.includes(schemeCode ?? "general")) {
    return false;
  }
  if (offer.rule !== "days_before_appointment") return true;
  if (daysBefore == null || daysBefore < 0) return false;
  if (offer.min_days_before != null && daysBefore < offer.min_days_before) return false;
  if (offer.max_days_before != null && daysBefore > offer.max_days_before) return false;
  return true;
}

export function offerDiscount(offer, subtotal) {
  if (!offer || !(subtotal > 0)) return 0;
  const raw = offer.kind === "percent" ? (subtotal * offer.value) / 100 : offer.value;
  return Math.round(Math.min(raw, subtotal));
}

export function bestOffer(offers, { daysBefore, schemeCode, subtotal }) {
  let best = null;
  let bestAmount = 0;
  for (const offer of offers) {
    if (!offerEligible(offer, { daysBefore, schemeCode })) continue;
    const amount = offerDiscount(offer, subtotal);
    if (amount > bestAmount || (amount === bestAmount && best && offer.priority > best.priority)) {
      best = offer;
      bestAmount = amount;
    }
  }
  return best ? { offer: best, discount: bestAmount } : { offer: null, discount: 0 };
}

// The patient-facing shape: no admin fields.
export const publicOffer = (o) =>
  o && {
    id: o.id,
    title: o.title,
    description: o.description,
    banner_text: o.banner_text,
    kind: o.kind,
    value: o.value,
    rule: o.rule,
    min_days_before: o.min_days_before,
    max_days_before: o.max_days_before,
    valid_to: o.valid_to ?? null,
    category_only: !!o.scheme_codes?.length,
  };

// Why a coupon does not apply to this booking, in words a patient reads in
// the coupon list; null when it applies.
export function ineligibleReason(offer, { daysBefore, schemeCode }) {
  if (offer.scheme_codes?.length && !offer.scheme_codes.includes(schemeCode ?? "general")) {
    return "Not available for your patient category";
  }
  if (offer.rule !== "days_before_appointment") return null;
  if (daysBefore == null || daysBefore < 0) return "Needs an upcoming appointment";
  const min = offer.min_days_before;
  const max = offer.max_days_before;
  if (min != null && daysBefore < min) {
    if (min === max)
      return min === 0 ? "Only on your visit day" : `Only ${min} days before your visit`;
    return `Book at least ${min} day${min === 1 ? "" : "s"} before your visit`;
  }
  if (max != null && daysBefore > max) {
    return max === 0 ? "Only on your visit day" : `Book within ${max} days of your visit`;
  }
  return null;
}

// Every live coupon with whether it applies to this booking and what it
// would save, so the app can show the full list and let the patient switch.
export function couponsFor(offers, { daysBefore, schemeCode, subtotal }) {
  return offers.map((offer) => {
    const reason = ineligibleReason(offer, { daysBefore, schemeCode });
    return {
      ...publicOffer(offer),
      eligible: !reason,
      reason,
      discount: reason ? 0 : offerDiscount(offer, subtotal),
    };
  });
}

// The coupon to apply: the patient's pick when it is valid for this booking,
// otherwise the best valid one. Re-checked on every quote and on the order,
// so a stale or forged pick can never apply an offer the booking doesn't earn.
export function pickOffer(offers, ctx, chosenId = null) {
  const chosen = chosenId ? offers.find((o) => o.id === chosenId) : null;
  if (chosen && offerEligible(chosen, ctx)) {
    return { offer: chosen, discount: offerDiscount(chosen, ctx.subtotal), auto: false };
  }
  return { ...bestOffer(offers, ctx), auto: true };
}

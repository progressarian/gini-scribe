import pool from "../../config/db.js";
import { ROLES } from "../../../shared/permissions.js";
import { daysUntil, financialYearEnd, rateEndingStage } from "../../../shared/financialYear.js";
import { raiseNotification, resolveNotificationsLike } from "../notifications.js";
import { indiaToday } from "./categoryResolver.js";
import { endingRates } from "./priceList.js";

export const RATE_ENDING_KEY = "billing:rates-ending:";
export const PRICE_LIST_LINK = "/settings/price-list";

const longDate = (isoDate) =>
  new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

const whenText = (daysLeft) =>
  daysLeft === 0 ? "today" : daysLeft === 7 ? "in 1 week" : `in ${plural(daysLeft, "day")}`;

async function isOpen(db, key) {
  const { rows } = await db.query(
    `SELECT 1 FROM notifications WHERE dedupe_key = $1 AND resolved_at IS NULL`,
    [key],
  );
  return rows.length > 0;
}

export async function runRateEndingSweep(db = pool, today = indiaToday()) {
  const endDate = financialYearEnd(today);
  const daysLeft = daysUntil(today, endDate);
  const stage = rateEndingStage(daysLeft);
  if (stage === null) {
    const resolved = await resolveNotificationsLike(db, RATE_ENDING_KEY);
    return { endDate, daysLeft, stage, raised: false, resolved };
  }
  const ending = await endingRates(endDate, db);
  if (!ending.rates) {
    const resolved = await resolveNotificationsLike(db, RATE_ENDING_KEY);
    return { endDate, daysLeft, stage, ...ending, raised: false, resolved };
  }
  const key = `${RATE_ENDING_KEY}${endDate}:${stage}`;
  const resolved = await resolveNotificationsLike(db, RATE_ENDING_KEY, [key]);
  if (await isOpen(db, key)) {
    return { endDate, daysLeft, stage, ...ending, raised: false, resolved };
  }
  await raiseNotification(db, {
    kind: "category_rates_ending",
    severity: daysLeft <= 1 ? "critical" : "warning",
    role: ROLES.ADMIN,
    title: `Category prices end ${whenText(daysLeft)}`,
    body: `${plural(ending.rates, "price")} across ${plural(ending.categories, "category", "categories")} ${ending.rates === 1 ? "ends" : "end"} on ${longDate(endDate)}. Update them before then; after that, new bills use the parent category's price or the base price.`,
    link: PRICE_LIST_LINK,
    entityType: "category_item_rates",
    entityId: endDate,
    dedupeKey: key,
  });
  return { endDate, daysLeft, stage, ...ending, raised: true, resolved };
}

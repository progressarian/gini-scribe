import "../loadEnv.js";
import pool from "../config/db.js";
import { indiaToday } from "../services/billing/categoryResolver.js";
import {
  createPaymentRule,
  ruleForLine,
  setPaymentRuleActive,
} from "../services/billing/paymentRules.js";
import { priceLine } from "../services/billing/priceLine.js";

const SCHEMES = ["cghs_pensioner", "cghs_referral"];
const ITEM_CODES = [
  "MAC-ABI",
  "MAC-VPT",
  "MAC-FUNDUS",
  "MAC-PKG-ABI-VPT",
  "MAC-PKG-ABI-VPT-FUNDUS",
  "HR-ABI-VPT",
  "HR-ABI-VPT-FUNDUS",
  "OPD-OI011",
];

const apply = process.argv.includes("--apply");
const revert = process.argv.includes("--revert");
const ctx = { actorId: null };
const today = indiaToday();

const ruleName = (item) => `Patient pays — ${item.code}`;
const rupees = (amount) => `₹${(amount / 100).toFixed(2)}`;

const target = new URL(process.env.DATABASE_URL);
console.log(`Database: ${target.hostname}:${target.port}${target.pathname}`);
console.log(apply ? "Mode: APPLY — changes will be saved\n" : "Mode: dry run — nothing is saved\n");

async function loadItems(client) {
  const { rows } = await client.query(
    `SELECT id, code, name, is_active FROM service_items WHERE code = ANY($1::text[])
      ORDER BY array_position($1::text[], code)`,
    [ITEM_CODES],
  );
  const missing = ITEM_CODES.filter((code) => !rows.some((row) => row.code === code));
  if (missing.length) throw new Error(`Items not found: ${missing.join(", ")}`);
  for (const row of rows.filter((item) => !item.is_active)) {
    console.log(`note  ${row.code} ${row.name} is deactivated, so it can't be billed — left alone`);
  }
  return rows.filter((row) => row.is_active);
}

async function namedRule(client, scheme, item) {
  const { rows } = await client.query(
    `SELECT id, is_active FROM category_payment_rules WHERE scheme_code = $1 AND name = $2`,
    [scheme, ruleName(item)],
  );
  return rows[0] ?? null;
}

const quote = async (client, scheme, item) => {
  const line = await priceLine({ item: item.id, category: scheme, date: today }, client);
  return `patient ${rupees(line.patient_payable)}, claim ${rupees(line.claim)}`;
};

async function removeRule(client, scheme, item) {
  const rule = await namedRule(client, scheme, item);
  if (!rule?.is_active) return false;
  const before = await quote(client, scheme, item);
  await setPaymentRuleActive(rule.id, false, ctx, client);
  console.log(
    `undo  ${scheme} ${item.code}: ${before} → ${await quote(client, scheme, item)} (rule ${rule.id} switched off)`,
  );
  return true;
}

async function addRule(client, scheme, item) {
  const current = await ruleForLine({ category: scheme, item: item.id, date: today }, client);
  if (current.scope === "item" && current.patient_pays === "full" && !current.from_parent) {
    console.log(`skip  ${scheme} ${item.code}: the patient already pays in full`);
    return false;
  }
  if (current.scope === "item" && !current.from_parent) {
    throw new Error(
      `${scheme} already has the item rule "${current.rule.name}" on ${item.code}; change it on the Categories page first`,
    );
  }
  const before = await quote(client, scheme, item);
  const existing = await namedRule(client, scheme, item);
  if (existing) {
    await setPaymentRuleActive(existing.id, true, ctx, client);
  } else {
    await createPaymentRule(
      {
        scheme_code: scheme,
        name: ruleName(item),
        service_item_id: item.id,
        patient_pays: "full",
        valid_from: today,
      },
      ctx,
      client,
    );
  }
  const after = await priceLine({ item: item.id, category: scheme, date: today }, client);
  if (after.claim !== 0 || after.payment_rule_scope !== "item") {
    throw new Error(`${scheme} ${item.code} would still not be paid in full by the patient`);
  }
  console.log(
    `set   ${scheme} ${item.code} ${item.name}: ${before} → patient ${rupees(after.patient_payable)}, claim ${rupees(after.claim)}`,
  );
  return true;
}

async function run() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const items = await loadItems(client);
    let changed = 0;
    for (const scheme of SCHEMES) {
      for (const item of items) {
        const done = revert
          ? await removeRule(client, scheme, item)
          : await addRule(client, scheme, item);
        if (done) changed += 1;
      }
    }
    if (apply) {
      await client.query("COMMIT");
      console.log(`\nSaved: ${changed} rule(s) changed.`);
    } else {
      await client.query("ROLLBACK");
      console.log(`\nDry run: ${changed} rule(s) would change. Rerun with --apply to save.`);
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

run()
  .catch((error) => {
    console.error(`Stopped: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());

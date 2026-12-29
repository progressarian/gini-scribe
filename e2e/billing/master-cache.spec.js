import { test, expect } from "@playwright/test";
import { getPool } from "../helpers/db.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { discountCode, newTag, payRule, setUp, tearDown } from "./phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { masterChanged, masterRows } = await import("../../server/services/billing/masterCache.js");
const { priceBill } = await import("../../server/services/billing/priceBill.js");
const { inTransaction } = await import("../../server/services/billing/transaction.js");
const { writeAudit } = await import("../../server/services/billing/audit.js");

const pool = getPool();
const tag = newTag();
const SETTINGS_SQL = "SELECT auto_add_consultation FROM billing_settings";
let ids;
let code;

function counting(db = pool) {
  const counter = {
    calls: 0,
    query(text, params) {
      counter.calls += 1;
      return db.query(text, params);
    },
  };
  return counter;
}

const keepFor = (ms) => {
  process.env.MASTER_CACHE_MS = String(ms);
  masterChanged();
};

class Undo extends Error {}

const undone = (work) =>
  inTransaction(async (client) => {
    await work(client);
    throw new Undo();
  }).catch((error) => {
    if (!(error instanceof Undo)) throw error;
  });

test.describe.serial("billing settings kept in memory for a short time", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    code = `MC${tag.toUpperCase()}`;
    await payRule(ids, ids.pensioner, {
      name: "half",
      patient_pays: "percent",
      patient_value: 50,
      valid_from: "2020-01-01",
    });
    await discountCode(ids, code, { value: 10 });
  });

  test.afterAll(async () => {
    process.env.MASTER_CACHE_MS = "0";
    masterChanged();
    await tearDown(ids);
  });

  test("1. the same read within the time is answered from memory, as a copy", async () => {
    keepFor(15000);
    const db = counting();
    const first = await masterRows(db, SETTINGS_SQL);
    first[0].auto_add_consultation = "changed by the caller";
    const second = await masterRows(db, SETTINGS_SQL);
    expect(db.calls).toBe(1);
    expect(typeof second[0].auto_add_consultation).toBe("boolean");
    second[0].auto_add_consultation = "changed again";
    expect(typeof (await masterRows(db, SETTINGS_SQL))[0].auto_add_consultation).toBe("boolean");
    await masterRows(db, "SELECT bill_at_check_in FROM billing_settings");
    expect(db.calls).toBe(2);
  });

  test("2. it is read again after the time, and always when the time is 0", async () => {
    keepFor(40);
    const db = counting();
    await masterRows(db, SETTINGS_SQL);
    await new Promise((resolve) => setTimeout(resolve, 80));
    await masterRows(db, SETTINGS_SQL);
    expect(db.calls).toBe(2);
    keepFor(0);
    await masterRows(db, SETTINGS_SQL);
    await masterRows(db, SETTINGS_SQL);
    expect(db.calls).toBe(4);
  });

  test("3. a settings change clears it, and the changing transaction reads fresh", async () => {
    keepFor(15000);
    const db = counting();
    await masterRows(db, SETTINGS_SQL);
    let inside = 0;
    await undone(async (client) => {
      await masterRows(client, SETTINGS_SQL);
      await writeAudit(client, {
        entity: "billing_settings",
        entityId: "1",
        action: "update",
        after: { note: `master cache spec ${tag}` },
      });
      const q = client.query.bind(client);
      client.query = (text, params) => {
        inside += 1;
        return q(text, params);
      };
      await masterRows(client, SETTINGS_SQL);
      await masterRows(client, SETTINGS_SQL);
      client.query = q;
    });
    expect(inside).toBe(2);
    await masterRows(db, SETTINGS_SQL);
    expect(db.calls).toBe(2);
  });

  test("4. a billing transaction that fails clears it", async () => {
    keepFor(15000);
    const db = counting();
    await masterRows(db, SETTINGS_SQL);
    await masterRows(db, SETTINGS_SQL);
    expect(db.calls).toBe(1);
    await undone(async () => {});
    await masterRows(db, SETTINGS_SQL);
    expect(db.calls).toBe(2);
  });

  test("5. a bill prices the same with the memory off, empty and filled", async () => {
    const bills = [
      { category: ids.paid, lines: [ids.hba1c, ids.abi, ids.brace], codes: [] },
      { category: ids.pensioner, lines: [ids.hba1c, ids.dressing, ids.brace], codes: [code] },
      { category: null, lines: [ids.dressing, ids.abi], codes: [code] },
      { category: ids.referral, lines: [ids.hba1c], codes: [] },
    ];
    const price = async (bill, db) =>
      JSON.stringify(
        await priceBill(
          {
            date: ids.day,
            role: "reception",
            category: bill.category,
            codes: bill.codes,
            lines: bill.lines.map((item, index) => ({ item, quantity: index === 1 ? 2 : 1 })),
          },
          db,
        ).catch((error) => ({ refused: error.status, message: error.message })),
      );
    for (const bill of bills) {
      keepFor(0);
      const off = counting();
      const before = await price(bill, off);
      keepFor(15000);
      const cold = counting();
      const empty = await price(bill, cold);
      const warm = counting();
      const filled = await price(bill, warm);
      expect(empty).toBe(before);
      expect(filled).toBe(before);
      expect(cold.calls).toBe(off.calls);
      expect(warm.calls).toBeLessThan(off.calls);
    }
  });
});

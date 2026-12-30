import pool from "../../config/db.js";
import { PATHOLOGY_GROUP_CODE } from "../../../shared/billingVocab.js";
import { bestCodes, packagePartsToAdd } from "./bills.js";
import { indiaToday } from "./categoryResolver.js";
import { priceBill } from "./priceBill.js";
import { searchDeskItems } from "./serviceItems.js";
import { httpError } from "./transaction.js";

export const estimateItems = (filters, db = pool) =>
  searchDeskItems({ ...filters, groupCode: PATHOLOGY_GROUP_CODE }, db);

async function assertLabItems(db, lines) {
  const ids = [...new Set(lines.map((line) => Number(line.item)))];
  const { rows } = await db.query(
    `SELECT i.id, i.name, g.code = $2 AS is_lab
       FROM service_items i
       JOIN service_subgroups s ON s.id = i.subgroup_id
       JOIN service_groups g ON g.id = s.group_id
      WHERE i.id = ANY($1::int[])`,
    [ids, PATHOLOGY_GROUP_CODE],
  );
  if (rows.length < ids.length) throw httpError(404, "That test doesn't exist");
  const other = rows.find((row) => !row.is_lab);
  if (other) throw httpError(400, `${other.name} is not a lab test, so it can't be estimated here`);
  return new Map(rows.map((row) => [row.id, row.name]));
}

async function refuseRepeats(db, split, names) {
  const firstEntry = new Map();
  for (const { entry, line } of split) {
    const id = Number(line.item);
    if (!firstEntry.has(id)) firstEntry.set(id, entry);
    if (firstEntry.get(id) === entry) continue;
    const { rows } = await db.query(`SELECT name FROM service_items WHERE id = $1`, [id]);
    const added = [...new Set([firstEntry.get(id), entry])]
      .map((index) => names[index])
      .filter((name) => name !== rows[0].name);
    throw httpError(
      409,
      `${rows[0].name} is added more than once: ${added.length ? `it is already part of ${added.join(" and ")}` : "it is on the list twice"}. Remove one of them.`,
    );
  }
}

async function withPackageParts(db, lines) {
  const split = [];
  for (const [entry, line] of lines.entries()) {
    const parts = await packagePartsToAdd(db, { item: line.item });
    if (!parts.length) {
      split.push({ entry, line });
      continue;
    }
    const rounds = Array.from({ length: Number(line.quantity ?? 1) });
    for (const item of rounds.flatMap(() => parts)) split.push({ entry, line: { item } });
  }
  return split;
}

async function readEstimate(input, db) {
  const names = await assertLabItems(db, input.lines);
  const split = await withPackageParts(db, input.lines);
  await refuseRepeats(
    db,
    split,
    input.lines.map((line) => names.get(Number(line.item))),
  );
  return {
    entries: split.map(({ entry }) => entry),
    price: (codes, reads = db) =>
      priceBill({ ...input, codes, lines: split.map(({ line }) => line) }, reads),
  };
}

export async function priceEstimate(input, db = pool) {
  const { entries, price } = await readEstimate(input, db);
  const priced = await price(input.codes ?? []);
  return {
    ...priced,
    lines: priced.lines.map((line, index) => ({ ...line, entry: entries[index] })),
  };
}

export async function estimateCodes(input, db = pool) {
  const { price } = await readEstimate(input, db);
  return bestCodes({ date: indiaToday(), onBill: input.codes ?? [], price }, db);
}

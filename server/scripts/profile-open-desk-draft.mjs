import { writeFileSync } from "node:fs";
import "../loadEnv.js";
import pool from "../config/db.js";
import { openDeskDraft } from "../services/billing/deskOpen.js";

const visitId = process.argv[2];
const actorId = Number(process.argv[3]) || null;
const runs = Number(process.argv[4]) || 1;
const billFile = process.argv[5];
if (!visitId) {
  console.error(
    "usage: node scripts/profile-open-desk-draft.mjs <visitId> [actorId] [runs] [billFile]",
  );
  process.exit(1);
}

const isCommit = (text) => /^\s*commit\b/i.test(text);
const textOf = (query) => (typeof query === "string" ? query : query.text);
const oneLine = (text) => text.replace(/\s+/g, " ").trim().slice(0, 110);

function dryRunPool(log) {
  const timed = async (source, args) => {
    const text = textOf(args[0]);
    const startedAt = performance.now();
    const sent = isCommit(text) ? ["ROLLBACK"] : args;
    try {
      return await source.query(...sent);
    } finally {
      log.push({ ms: performance.now() - startedAt, text: isCommit(text) ? "ROLLBACK" : text });
    }
  };
  return {
    connect: async () => {
      const source = await pool.connect();
      return {
        source,
        query: (...args) => timed(source, args),
        release: () => source.release(),
      };
    },
    query: () => {
      throw new Error("A query outside the transaction was refused in this dry run");
    },
  };
}

async function profile(run) {
  const log = [];
  const startedAt = performance.now();
  const bill = await openDeskDraft(
    visitId,
    { actorId, actorName: "profile", role: "admin" },
    dryRunPool(log),
  );
  const total = performance.now() - startedAt;
  if (billFile) writeFileSync(billFile, JSON.stringify(bill, null, 2));
  const inQueries = log.reduce((sum, entry) => sum + entry.ms, 0);
  console.log(`\nrun ${run}: ${log.length} statements, ${total.toFixed(0)} ms total`);
  console.log(
    `  in statements ${inQueries.toFixed(0)} ms, bill ${bill.id}, lines ${bill.lines.length}`,
  );
  log.forEach((entry, index) =>
    console.log(
      `  ${String(index + 1).padStart(3)} ${entry.ms.toFixed(0).padStart(5)} ms  ${oneLine(entry.text)}`,
    ),
  );
}

try {
  for (let run = 1; run <= runs; run += 1) await profile(run);
} finally {
  await pool.end();
}

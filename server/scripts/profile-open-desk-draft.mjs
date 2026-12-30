import { writeFileSync } from "node:fs";
import "../loadEnv.js";
import { closePool, dryRunPool, printRun } from "./dryRunPool.mjs";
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
  printRun(`run ${run}`, log, total);
  console.log(`  bill ${bill.id}, lines ${bill.lines.length}`);
}

try {
  for (let run = 1; run <= runs; run += 1) await profile(run);
} finally {
  await closePool();
}

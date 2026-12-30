import pool from "../../config/db.js";
import { inTransaction, unitsUnguarded } from "./transaction.js";
import { clearReceptionLines, lockedVisitFacts, openDraftOn } from "./bills.js";
import { consultationForDesk, settleOrdersOnPaidBills, testsForDesk } from "./visitLines.js";
import { healthrayLinesForDesk } from "./healthrayBillLines.js";
import { labCaseTestsForDesk } from "./labCaseLines.js";
import { autofillState, rememberAutofill } from "./autofillKey.js";
import { holdVisit, releaseHeldVisits } from "../giniflow/visitGate.js";

const FILL_SAVEPOINT = "billing_desk_fill";

async function fillFromVisit(client, visitId, opening) {
  await consultationForDesk(visitId, opening, client);
  await healthrayLinesForDesk(visitId, opening, client);
  await testsForDesk(visitId, opening, client);
  await labCaseTestsForDesk(visitId, opening, client);
  await clearReceptionLines(visitId, opening, client);
}

async function fillDraft(client, visitId, opening) {
  await client.query(`SAVEPOINT ${FILL_SAVEPOINT}`);
  const clean = await unitsUnguarded(client, () => fillFromVisit(client, visitId, opening));
  if (clean) return;
  await client.query(`ROLLBACK TO SAVEPOINT ${FILL_SAVEPOINT}`);
  await fillFromVisit(client, visitId, opening);
}

async function openHeldVisit(client, visit, opening) {
  await settleOrdersOnPaidBills(visit.id, opening, client);
  const { current, version } = await autofillState(client, visit.id);
  if (current) return openDraftOn(client, visit.id, { ...opening, skipPriceCatchUp: true }, visit);
  await fillDraft(client, visit.id, opening);
  const opened = await openDraftOn(
    client,
    visit.id,
    { ...opening, versionBeforeFill: version },
    visit,
  );
  await rememberAutofill(client, opened.id, visit.id, opening);
  return opened;
}

export async function openDeskDraft(visitId, ctx, db = pool) {
  const opening = { ...ctx, unsavedDraft: true };
  return inTransaction(async (client) => {
    const visit = await lockedVisitFacts(client, visitId);
    holdVisit(client, visit.id);
    try {
      return await openHeldVisit(client, visit, opening);
    } finally {
      releaseHeldVisits(client);
    }
  }, db);
}

import pool from "../../config/db.js";
import { CAPABILITIES as CAP, hasCapability } from "../../../shared/permissions.js";
import { approvalCounts } from "../slots/approvalDecisions.js";
import { countPending } from "../patientApp/dateRequests.js";
import { countWaiting } from "../patientApp/serviceRequests.js";

const WAITING_SQL = `
  SELECT COUNT(*) FILTER (WHERE kind NOT IN ('test_cancel', 'report_release'))::int AS desk,
         COUNT(*) FILTER (WHERE kind = 'test_cancel')::int AS cancellations,
         COUNT(*) FILTER (WHERE kind = 'report_release')::int AS releases
    FROM billing_requests
   WHERE status = 'pending'`;

// Before the app_date_requests migration runs, the inbox still loads.
async function dateChangesWaiting(who, db) {
  const kinds = [
    ...(hasCapability(who, CAP.APP_DATE_VISIT_DECIDE) ? ["visit"] : []),
    ...(hasCapability(who, CAP.APP_DATE_LAB_DECIDE) ? ["lab"] : []),
  ];
  if (!kinds.length) return null;
  return countPending(kinds, db).catch(() => 0);
}

export async function approvalsWaiting(who, db = pool) {
  const { rows } = await db.query(WAITING_SQL);
  return {
    deskRequests: hasCapability(who, CAP.BILLING_MASTER) ? rows[0].desk : null,
    testCancellations: hasCapability(who, CAP.GINIFLOW_TEST_CANCEL_DECIDE)
      ? rows[0].cancellations
      : null,
    reportReleases: hasCapability(who, CAP.LAB_REPORT_RELEASE_DECIDE) ? rows[0].releases : null,
    dateChanges: await dateChangesWaiting(who, db),
    // Before the app_service_requests migration runs, the inbox still loads.
    serviceRequests: hasCapability(who, CAP.APP_DATE_VISIT_DECIDE)
      ? await countWaiting(["desk"], db).catch(() => 0)
      : null,
    bookingApprovals: hasCapability(who, CAP.BOOKING_APPROVE)
      ? (await approvalCounts({ client: db })).pending
      : null,
  };
}

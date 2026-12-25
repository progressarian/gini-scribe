# 113: Lab Admin and Admin cancel a test at any stage

Supersedes the "refused once a result exists" rule of `68-CANCEL-AFTER-COLLECTION-PLAN.md` for these
two roles only. Every other role keeps the cancel before collection and "Request urgent cancellation"
after it.

## Rules

1. After the sample is taken, only Lab Admin and Admin cancel (`GINIFLOW_TEST_CANCEL_ANY`). The server
   sets `cancelAny` from the caller's capability; it is never read from the request body.
2. Results and reports are removed from every screen. A copy stays in `giniflow_cancelled_outputs`,
   which is append-only. Stored files are not deleted.
3. The cancel counts as the refund approval. The person who cancels is recorded as both requester and
   approver, and reception can pay at once.
4. Lab and machine tests are covered. Lab Admin also holds the Machine Room, Echo and X-Ray stations.

## Limits

- A cancel after results are out cannot be restored. The test is ordered again.
- One report file covering several tests stays for the remaining tests.
- Copies already downloaded, or typed into a note, cannot be recalled.
- If another refund on the same bill is waiting, the money stays "waiting for admin".
- An order with an insurance claim still refuses a single-test cancel.
- Copies in the MyHealth Genie app are removed after commit, best effort. A failure is only logged.

## Code

| Part | File |
|---|---|
| Cancel | `server/services/giniflow/testCancel.js` |
| Archive and hide | `server/services/giniflow/cancelledOutputs.js` |
| Refund approval | `server/services/billing/billingRequests.js` `refundCancelledTest` |
| Restore refusal | `server/services/giniflow/testRestore.js` |
| Screens | `CancelTestControl.jsx`, `LabRoom.jsx`, `MachineStationPage.jsx` |

## Status

- Not built: the reception route, the "Cancelled tests — today" section in Refunds, and the toast.
  `server/services/giniflow/receptionCancels.js` exists but no route uses it.
- Not run: any end-to-end test of this change.
- Known gap: an order whose only output is `report_file_url` is not archived and stays restorable.

## Going live

Apply `server/migrations/2027-04-04_cancelled_outputs.sql` before deploying this code.

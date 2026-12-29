# 98 — Editing a final bill in place

Status: **built 27 Nov 2026**. Supersedes the credit-and-re-issue design in
`70-BILL-CORRECTION-PLAN.md` for everyday counter corrections (the hospital chose to keep the
same bill number).

## What reception can do

A final, printed bill can be opened with **Edit bill** (capability `BILLING_EDIT_FINAL`,
granted to reception, reception_admin and admin). While the edit is open the counter's normal
line, quantity, price, code and discount controls work on the final bill. **Save changes…**
asks for a reason, shows what changed (added / removed / changed lines, total before and after,
already collected, due after saving), saves and reprints. **Discard changes** puts the bill back
exactly as it was.

## Rules

| Rule                                                                                                                                                                                        | Where                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Same `bill_no`, `status = 'final'`, `finalised_*` kept; `revision_no` goes up by one per saved edit                                                                                         | `billEdit.js` `saveEdit`                                        |
| Every final bill can be edited — including bills with a credit note, an open request, a settled payer claim or a replacement bill. Only cancelled bills (and credit notes themselves) can't | `billEdit.js` `editRefusal`                                     |
| Lines refunded on a credit note stay in the bill's totals; a partly refunded line can't be removed or cut below the refunded quantity                                                       | `bills.js` `creditedLineTotals`, `creditedOf`                   |
| Claim status follows the claim amount (pending ↔ none); a bill whose payer already paid must keep a claimed line                                                                            | `bills.js` `saveTotals`                                         |
| Refund, final-bill discount and cancel are refused while an edit is open                                                                                                                    | `editLock.js` `assertNotEditing`                                |
| Lines already on the bill keep the rate they were billed at; only new lines take today's price                                                                                              | `bills.js` `frozenRates` → `priceLine.js` fixed rate (`frozen`) |
| The total can never drop below what was collected — use Refund for that part                                                                                                                | `bills.js` `saveTotals`                                         |
| A higher total shows as due (Dues list) and is collected normally                                                                                                                           | `dues.js` `DUE_BILLS`                                           |
| Every save writes an append-only `bill_revisions` row (full before/after snapshot + reason) and a `billing_audit` entry                                                                     | migration `2027-02-01_bill_edit_in_place.sql`                   |
| Printed bill shows "Revised bill — revision N on …", or "BEING EDITED — NOT FINAL" while an edit is open                                                                                    | `billPdf.js` `revisionBannerHtml`                               |
| Test orders, lab steps and membership card uses are re-synced on save                                                                                                                       | `billEdit.js` `saveEdit`                                        |

## Compliance note

Changing a GST tax invoice under the same number departs from credit-note practice. The
immutable revision log, mandatory reason, audit trail and "Revised" print banner are there so
every printed copy can be traced. The accountant should confirm this is acceptable for GST filing.

## Tests

`e2e/billing/edit/E1-edit-final-bill.spec.js`, `E3-edit-and-membership-screens.spec.js` (test 1).

## A bigger discount on a bill that is already paid

A bill's own total can't drop below what was collected. When an edit's discount would do that,
the counter explains how much has to go back and offers **Give discount and refund…**: the edit is
closed and the discount opens for review with the amount worked out. This works for a discount on one
line, on a package, on the whole bill, and for a code (`RefundForDiscount.jsx`).

- A % there is the bill's total discount as a share of the full amount: 20% on a ₹3,400 bill that
  already had 10% gives ₹340 more (`creditNotes.js` `wholeBillDiscount`). Asking for a % already
  reached is refused.
- The money goes back one of four ways, chosen by staff on the confirm screen, with nothing
  preselected (`bills.payback_mode`, migrations `2027-02-05_credit_note_payback_mode.sql` and
  `2027-04-12_credit_note_payback_upi.sql`):
  - **Refund in cash now**: a cash pay-out, even if the patient paid by UPI or in HealthRay. The
    original payment is not changed.
  - **Refund by UPI now**: recorded as paid out by UPI, with an optional transaction ID.
  - **Keep in the patient's deposit.**
  - **Pay back the way they paid**, later, from Refunds.
- Bill summary: Total ₹3,060 · Credited ₹340 · Refunded ₹340 · Net charged ₹2,720.

## Swapping a wrong item on a paid bill

Built 28 Dec 2026. When a paid item was billed by mistake, reception corrects it on the same bill.

- In an open edit, removing an item that would take the total below what was collected offers
  **Refund when saved**. The item stays listed with that mark, and **Keep on bill** undoes it.
- On save the item is removed outright when the replacement covers what was collected. Otherwise the
  bill gets a revision and a refund request for the item (`billEdit.js` `takeOffLines`, `saveEdit`).
- Only the difference goes back. A ₹500 item swapped for a ₹100 one on a ₹1,450 bill: the bill becomes
  ₹1,550, the credit note is ₹500, and ₹400 is paid back.
- An admin still approves the refund, and reception pays it out from Refunds. Until it is approved the
  bill can show the replacement's price as due; it should not be collected.
- Consultations use **Change consultant**. Whole packages and quantity cuts still use **Refund**.

Tests: `e2e/billing/edit/E8-swap-wrong-item-same-bill.spec.js`.

## Correcting a wrong category

**Change category** beside the category badge opens the edit (or, on a draft, moves to the picker).

- Confirming a category prices every line again with that category's rates, payment rules and
  discounts. The kept rates of the edit apply again if the original category is picked back.
- Saving asks for a reason, records the category before and after, and requires the referral number
  or letter when the new category needs them. Discarding restores the old category and its details.
- Discarding an edit that is already closed is not an error; it returns the bill as it stands now.
- The patient's profile changes on save, and only if it still holds the category being corrected.
- Refused when the payer has already paid the claim, when the bill has a credit note, or when the
  new total is below what was collected (refund the bill, then make a new one).

Tests: `e2e/billing/edit/E6-change-category-on-final-bill.spec.js`.

## Correcting a wrong consultant

**Change consultant** beside the consultant's name opens the edit and moves to the picker.

- The consultation fee is swapped for the new doctor's, or removed for Lab (tests only).
- The visit moves (or becomes lab only) only when the edit is **saved**, so discarding leaves both the
  bill and the floor as they were. A patient a doctor has already started with stays where they are.
- Refused when the new total is below what was collected: refund the consultation first.
- A consultant fee change still waiting at the counter for the same doctor is closed by the save.

Tests: `e2e/billing/edit/E7-change-consultant-on-final-bill.spec.js`.

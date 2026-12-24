# 111 — Shift tab: patient-wise collections and end-of-day matching

Status: built (2026-12-24). Needs migration `2027-03-31_cash_shift_card_upi_count.sql` **before** deploy.

## What it does

- Reception › Shift lists the money taken, one row per patient per day, split into cash, card, UPI,
  NEFT and refunds. A row opens to its receipts and bill items.
- Everyone can filter by date (Today, Yesterday, This week, This month, Last month, Custom).
- Reception sees only its own login. `BILLING_REPORTS` holders (admin, reception admin) see every
  login and can pick one.
- The match-and-close card and the shift list show to reception only. `BILLING_REPORTS` holders see and
  close shifts from Staff & shifts (`/billing/staff`).
- Closing a shift matches cash, card and UPI. Each difference is saved with the shift.

## Rules

- A shift is optional. Cash is taken and paid back without one, and is tracked by the login that
  handled it (`payments.received_by`).
- If a shift is open, cash still joins it. A cash refund larger than that drawer holds is recorded on
  the login only (`shift_id` null), so the shift can still be closed.
- The list follows the **dates**; the match card follows the **whole shift**, which can span days.
- Totals cover the dates and login, and do not change with search or method. The table footer does.
- Voided receipts are listed but not counted. Deposit money used on a bill is not new money.
- Pharmacy payments taken by the same login are included, and count in expected card and UPI.
- HealthRay and prepaid payments are left out of this page.
- Expected card / UPI = taken − paid back on the shift. A payment-mode correction or a deposit void
  after closing recalculates them; the handover snapshot keeps the figures as handed over.
- A missing card or UPI count is saved as null and shown as "Not matched".

## Where

| Piece           | File                                                                                     |
| --------------- | ---------------------------------------------------------------------------------------- |
| Endpoint        | `GET /api/billing/shifts/collections` in `server/routes/billing.js`                      |
| List and totals | `server/services/billing/shiftCollections.js`                                            |
| Matching        | `server/services/billing/cashShifts.js` (`tally`)                                        |
| Screen          | `src/components/billing/counter/ShiftPanel.jsx`, `src/components/billing/counter/shift/` |
| Date presets    | `src/components/billing/staff/rangeFilters.js` (shared with Staff & shifts)              |
| Tests           | `e2e/billing/staff/SD-04-*`, `SD-05-*`                                                   |

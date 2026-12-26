# 111 — Collections tab: patient-wise collections by login

Status: built (2026-12-24). Needs migration `2027-03-31_cash_shift_card_upi_count.sql` **before** deploy.

## What it does

- Reception › Collections (`?tab=shift`) lists the money taken, one row per patient per day, split into cash, card, UPI,
  NEFT and refunds. A row opens to its receipts and bill items.
- Everyone can filter by date (Today, Yesterday, This week, This month, Last month, Custom).
- Reception sees only its own login. `BILLING_REPORTS` holders (admin, reception admin) see every
  login and can pick one.
- Reception has no shift to open, match or close (removed 2026-12-24): every receptionist has their own
  login, so money is tracked by login. `BILLING_REPORTS` holders still see and close older shifts from
  Staff & shifts (`/billing/staff`).

## Rules

- Cash is taken and paid back without a shift and is tracked by the login that handled it
  (`payments.received_by`).
- Reception can correct a payment's mode or void a deposit receipt only when their own login took it,
  on the same India day. A reception admin / admin can do it any time (`ownPaymentToday`).
- A shift left open from before keeps collecting that login's payments until an admin closes it. A
  payment on a closed shift can be changed only by an admin.
- Totals cover the dates and login, and do not change with search or method. The table footer does.
- Voided receipts are listed but not counted. Deposit money used on a bill is not new money.
- Pharmacy payments taken by the same login are included, and count in expected card and UPI.
- The Excel file's Patients sheet has the discount code (or the automatic rule's name, or "Manual
  discount") and the discount amount. A bill paid over several days counts once, on its first day in
  the file; cancelled bills, voided-only payments and credit notes are left out.
- HealthRay and prepaid payments are left out of this page.
- Expected card / UPI = taken − paid back on the shift. A payment-mode correction or a deposit void
  after closing recalculates them; the handover snapshot keeps the figures as handed over.
- A missing card or UPI count is saved as null and shown as "Not matched".

## Where

| Piece           | File                                                                                     |
| --------------- | ---------------------------------------------------------------------------------------- |
| Endpoint        | `GET /api/billing/shifts/collections` in `server/routes/billing.js`                      |
| List and totals | `server/services/billing/shiftCollections.js`                                            |
| Older shifts    | `server/services/billing/cashShifts.js`                                                  |
| Screen          | `src/components/billing/counter/ShiftPanel.jsx`, `src/components/billing/counter/shift/` |
| Date presets    | `src/components/billing/staff/rangeFilters.js` (shared with Staff & shifts)              |
| Tests           | `e2e/billing/staff/SD-04-*`, `SD-05-*`                                                   |

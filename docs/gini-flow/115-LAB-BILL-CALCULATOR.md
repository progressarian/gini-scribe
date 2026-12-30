# 115 — Lab bill calculator

A **Bill calculator** tab in both lab rooms (`?view=calculator`). Lab staff add tests and see the cost
before any bill exists. Nothing is saved.

## Decisions

- Check cost only: no bill, bill number, patient or payment change.
- Lab tests only: active items in the service group `LAB` (Pathology).
- Home collection is on by default and applies `HMCOL10` as an automatic code, as on a home visit's bill.
- Category, age and gender are optional. Without them the price is the General price.
- The custom discount is on the whole bill, not on one test.

## How it works

| Part                                    | Where                                                                                               |
| --------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Prices, coupons, packages, totals       | `priceBill` — the same engine as the billing counter                                                |
| Lab-only checks, package split, repeats | `server/services/billing/estimate.js`                                                               |
| Suggested coupons                       | `bestCodes` in `bills.js`, shared with the counter                                                  |
| Routes                                  | `GET /api/billing/estimate/items`, `POST /api/billing/estimate`, `POST /api/billing/estimate/codes` |
| Screen                                  | `src/components/giniflow/lab/calculator/`                                                           |

- Access is `BILLING_DESK` plus access to the lab room.
- The routes sit above the `billingChanged` hook in `routes/billing.js`, so an estimate never refreshes
  the counter's patient list.
- A test that is already inside an added package is refused, because a real bill refuses it too.
- The estimate is held in `LabRoom`, so it survives a tab change and clears on reload.

## Limits

- Coupons limited per patient can't be checked without a real patient; the final bill may refuse one.
- Membership discounts need a real card and are not included.

## Tests

`e2e/billing/counter/lab-estimate.spec.js` (includes the same tests on a real home-collection bill) and
`e2e/giniflow/G231-lab-bill-calculator.spec.js`.

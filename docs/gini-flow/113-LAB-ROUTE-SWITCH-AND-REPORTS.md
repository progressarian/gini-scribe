# 113: Lab route switch and reports per side

## What it does

- Admin and Lab admin can move a test between the in-house lab and an outside lab at any time.
- A test is with one lab only. An order may hold tests of both.
- Each side holds its own report files. Files can be added, viewed and deleted one by one.
- Every switch, upload, deletion and "sent" mark is written to `giniflow_lab_route_log`.

## Rules

| Rule | Where |
|---|---|
| `giniflow_lab_orders.is_outsourced` is true only when every test is outside | `labRouteState.applyOrderSides` |
| `giniflow_lab_order_tests.lab_route` null means "follow the order" | `shared/labRoute.sideOfTest` |
| A mixed order follows the in-house steps. Its outside part uses `outside_sent_at` and `outside_uploaded_at` | `outsidePending.js` |
| Coming back in-house after sending or reporting reopens the order at "sample collected" | `labRoute.switchLabRoute` |
| Old HealthRay cases switch as a whole | `lab_cases.lab_route` |
| Bill, price and payment never change on a switch | nothing in billing is called |

## Report files

- Main report: `documents.giniflow_lab_order_id` (one per order).
- Other reports: `documents.giniflow_extra_report_of`.
- Case reports: `documents.notes = 'lab_case:<case_no>'`; the current one is `lab_cases.pdf_storage_path`.
- `documents.lab_side` records which lab the file came from and survives a switch.
- Deleting the main report promotes the newest file of the same side. Deleting the last one reopens that side.

## Permissions

| Action | Capability |
|---|---|
| Switch lab | `GINIFLOW_LAB_ROUTE_SWITCH` (Admin, Lab admin) |
| Add or delete outside reports, mark sent | `GINIFLOW_STATION_LAB` |
| Add or delete in-house reports | `GINIFLOW_STATION_LAB_PROCESS` |

## API

- `POST /api/giniflow/stations/lab/route`
- `POST /api/giniflow/stations/lab/:orderId/outside-sent`
- `GET | POST /api/giniflow/stations/lab/attachments/:kind/:ref`
- `DELETE /api/giniflow/stations/lab/attachments/:kind/:ref/:docId`

## Release

Apply `server/migrations/2027-04-03_lab_test_route.sql` before deploying the code. The lab queue reads the new columns and fails without them.

Tests: `e2e/giniflow/G205-lab-route-switch.spec.js`, `G63`.

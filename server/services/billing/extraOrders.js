export const EXTRA_TEST = "extra_lab_test_id";
export const EXTRA_REFUNDED = "extra_lab_test_refunded";

export const EXTRA_TEST_SQL = (test, lineCondition) => `EXISTS (
  SELECT 1 FROM bill_lines bl
    JOIN billing_audit xa ON xa.entity = 'bill_lines' AND xa.entity_id = bl.id::text
   WHERE ${lineCondition} AND xa.after ->> '${EXTRA_TEST}' = ${test}::text)`;

const EXTRA_TESTS_SQL = (lineCondition) => `
  SELECT bl.id AS line_id, bl.visit_id, t.id AS test_id, t.test_name, o.id AS order_id,
         o.sample_status, (xa.after ->> 'sample_no')::int AS sample_no
    FROM bill_lines bl
    JOIN billing_audit xa ON xa.entity = 'bill_lines' AND xa.entity_id = bl.id::text
         AND xa.after ? '${EXTRA_TEST}'
    JOIN giniflow_lab_order_tests t ON t.id = (xa.after ->> '${EXTRA_TEST}')::uuid
         AND t.status <> 'cancelled'
    JOIN giniflow_lab_orders o ON o.id = t.lab_order_id
   WHERE ${lineCondition}
   ORDER BY bl.line_no, sample_no, t.id`;

const queryRows = async (db, sql, params) => (await db.query(sql, params)).rows;

export const extraTestsOfBill = (db, billId) =>
  queryRows(db, EXTRA_TESTS_SQL("bl.bill_id = $1"), [billId]);

export const extraTestsOfVisits = (db, visitIds) =>
  queryRows(db, EXTRA_TESTS_SQL("bl.visit_id = ANY($1::uuid[])"), [visitIds]);

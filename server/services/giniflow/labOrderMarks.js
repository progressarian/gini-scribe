import { extraTestsOfVisits } from "../billing/extraOrders.js";
import { refundedLabTests } from "../billing/refundedTests.js";

const VISIT_TESTS_SQL = `
  SELECT o.id AS order_id, o.visit_id, t.id AS test_id, t.test_name
    FROM giniflow_lab_orders o
    JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
   WHERE o.visit_id = ANY($1::uuid[]) AND o.kind = 'lab' AND o.sample_status <> 'cancelled'
     AND t.status <> 'cancelled'
   ORDER BY o.created_at, o.id, t.id`;

const addTo = (map, key, value) => map.set(key, [...(map.get(key) ?? []), value]);

function sampleNumbers(tests, extras) {
  const extraNo = new Map(extras.map((extra) => [extra.test_id, extra.sample_no]));
  const sameTest = new Map();
  for (const test of tests) addTo(sameTest, `${test.visit_id}:${test.test_name}`, test);
  const numbers = new Map();
  for (const group of sameTest.values()) {
    if (group.length < 2) continue;
    const ordered = [
      ...group.filter((test) => !extraNo.has(test.test_id)),
      ...group
        .filter((test) => extraNo.has(test.test_id))
        .sort((a, b) => extraNo.get(a.test_id) - extraNo.get(b.test_id)),
    ];
    ordered.forEach((test, index) =>
      numbers.set(test.order_id, Math.max(numbers.get(test.order_id) ?? 1, index + 1)),
    );
  }
  return numbers;
}

export async function labOrderMarks(db, visitIds) {
  const visits = [...new Set(visitIds.filter(Boolean))];
  if (!visits.length) return { sampleNo: new Map(), refunded: new Map() };
  const { rows: tests } = await db.query(VISIT_TESTS_SQL, [visits]);
  const extras = await extraTestsOfVisits(db, visits);
  const refunded = new Map();
  for (const test of await refundedLabTests(db, visits)) {
    addTo(refunded, test.order_id, {
      testId: test.test_id,
      name: test.test_name,
      billNo: test.bill_no,
    });
  }
  return { sampleNo: sampleNumbers(tests, extras), refunded };
}

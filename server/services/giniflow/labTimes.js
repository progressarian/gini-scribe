export const ORDER_RESULTS_AT_SQL = (o) => `(
  SELECT e.occurred_at FROM giniflow_lab_order_events e
   WHERE e.lab_order_id = ${o}.id AND e.track = 'sample' AND e.status = 'results_ready'
   ORDER BY e.occurred_at DESC LIMIT 1
)`;

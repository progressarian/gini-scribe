import { IST_TODAY } from "./istDay.js";

export const PLAN_CHANGED_SINCE_RX_SQL = (visit, doc, only = () => "") => `(
  ${visit}.visit_date = ${IST_TODAY}
  AND GREATEST(
    (SELECT max(cp.updated_at) FROM giniflow_care_plans cp
      WHERE cp.visit_id = ${visit}.id${only("cp")}),
    (SELECT max(o.created_at) FROM giniflow_lab_orders o
      WHERE o.visit_id = ${visit}.id
        AND EXISTS (SELECT 1 FROM giniflow_lab_order_events e
                     WHERE e.lab_order_id = o.id AND e.actor_role = 'mo_sd'))
  ) > COALESCE((${doc}.extracted_data->>'builtAt')::timestamptz, '-infinity')
)`;

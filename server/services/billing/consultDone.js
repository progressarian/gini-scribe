import { CHAIN, chainIndex } from "../../../shared/giniflowStatus.js";

const SEEN_BY_DOCTOR = CHAIN.slice(chainIndex("doctor_done"), chainIndex("dispensed") + 1)
  .map((status) => `'${status}'`)
  .join(", ");

const LEFT_WITHOUT_CONSULTATION = `(e.meta ->> 'source' IS NOT DISTINCT FROM 'counter_end_visit'
  OR e.meta ->> 'reason' IS NOT DISTINCT FROM 'lab_only_reports_complete')`;

export const CONSULT_DONE_SQL = (visit) => `(${visit}.current_status = ANY(ARRAY[${SEEN_BY_DOCTOR}])
  OR EXISTS (SELECT 1 FROM giniflow_visit_events e
              WHERE e.visit_id = ${visit}.id
                AND (e.status = ANY(ARRAY[${SEEN_BY_DOCTOR}])
                     OR (e.status = 'exited' AND NOT ${LEFT_WITHOUT_CONSULTATION}))))`;

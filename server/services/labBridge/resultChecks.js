import { BLOCKING_INSTRUMENT_FLAGS, MASKED_VALUE, unitsDiffer } from "../../../shared/labBridge.js";

export const TYPED_BY_HAND_SQL = `EXISTS (
    SELECT 1 FROM lab_catalog_audit e
     WHERE e.entity = 'analyzer_result' AND e.entity_id = r.id::text AND e.action = 'edit_value')`;

const noValue = (row) =>
  !String(row.value_text ?? "").trim() &&
  (row.qualitative === null || row.qualitative === undefined);

const errorReported = (row) => BLOCKING_INSTRUMENT_FLAGS.includes(row.instrument_flag);

export const blockedReason = (row) => {
  if (MASKED_VALUE.test(row.value_text ?? "")) {
    return `The analyzer gave no value (${row.value_text}) — rerun the tube or reject this result`;
  }
  if (noValue(row)) return "The analyzer sent no value — rerun the tube or reject this result";
  if (errorReported(row) && !row.typed_by_hand) {
    return "The analyzer reported an error on this result — rerun the tube or reject it";
  }
  if (unitsDiffer(row.analyzer_unit, row.unit, row.value_factor)) {
    return `The analyzer sent the unit ${row.analyzer_unit} but the code list says ${row.unit} — check the code list before verifying`;
  }
  return null;
};

export const alarmNote = (row) => {
  if (row.alarms?.length) return `Analyzer alarm ${row.alarms.join(", ")}`;
  if (errorReported(row) && row.typed_by_hand) {
    return "The analyzer reported an error and this value was typed by hand";
  }
  return null;
};

export const alarmReason = (row) => {
  const note = alarmNote(row);
  if (!note) return null;
  return row.alarms?.length
    ? `${note} — rerun the tube, reject it, or verify anyway with a reason`
    : `${note} — verify anyway with a reason`;
};

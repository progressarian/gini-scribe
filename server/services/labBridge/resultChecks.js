import { BLOCKING_INSTRUMENT_FLAGS, MASKED_VALUE, unitsDiffer } from "../../../shared/labBridge.js";

const noValue = (row) =>
  !String(row.value_text ?? "").trim() &&
  (row.qualitative === null || row.qualitative === undefined);

export const blockedReason = (row) => {
  if (MASKED_VALUE.test(row.value_text ?? "")) {
    return `The analyzer gave no value (${row.value_text}) — rerun the tube or reject this result`;
  }
  if (noValue(row)) return "The analyzer sent no value — rerun the tube or reject this result";
  if (BLOCKING_INSTRUMENT_FLAGS.includes(row.instrument_flag)) {
    return "The analyzer reported an error on this result — rerun the tube or reject it";
  }
  if (unitsDiffer(row.analyzer_unit, row.unit, row.value_factor)) {
    return `The analyzer sent the unit ${row.analyzer_unit} but the code list says ${row.unit} — check the code list before verifying`;
  }
  return null;
};

export const alarmReason = (row) =>
  row.alarms?.length
    ? `Analyzer alarm ${row.alarms.join(", ")} — rerun the tube, reject it, or verify anyway with a reason`
    : null;

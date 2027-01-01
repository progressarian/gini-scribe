import {
  AUDIT_BILL_SORT_DEFAULT,
  AUDIT_PAGE_SIZE,
  AUDIT_PAGE_SIZES,
} from "../../../../shared/billingAudit";
import { filterValues } from "../../../../shared/patientSheet";

const RANGE_KEYS = ["from", "to", "from_time", "to_time"];

export const NO_SHEET_FILTERS = {
  consultant: [],
  visit_type: [],
  category: [],
  sub_category: [],
  payment: [],
  mode: [],
  sort: AUDIT_BILL_SORT_DEFAULT,
};

export function readSheetState(params, today) {
  const size = Number(params.get("page_size"));
  return {
    q: params.get("q") ?? "",
    from: params.get("from") ?? today,
    to: params.get("to") ?? today,
    from_time: params.get("from_time") ?? "",
    to_time: params.get("to_time") ?? "",
    filters: Object.fromEntries(
      Object.entries(NO_SHEET_FILTERS).map(([key, blank]) => [
        key,
        Array.isArray(blank) ? filterValues(params.get(key)) : (params.get(key) ?? blank),
      ]),
    ),
    page: Math.max(1, Number(params.get("page")) || 1),
    page_size: AUDIT_PAGE_SIZES.includes(size) ? size : AUDIT_PAGE_SIZE,
  };
}

export function writeSheetState(state) {
  const next = new URLSearchParams();
  for (const key of ["q", ...RANGE_KEYS]) if (state[key]) next.set(key, state[key]);
  for (const [key, value] of Object.entries(state.filters)) {
    const text = String(value);
    if (text && value !== NO_SHEET_FILTERS[key]) next.set(key, text);
  }
  if (state.page > 1) next.set("page", String(state.page));
  if (state.page_size !== AUDIT_PAGE_SIZE) next.set("page_size", String(state.page_size));
  return next;
}

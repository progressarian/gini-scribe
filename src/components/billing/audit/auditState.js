import {
  AUDIT_BILL_SORT_DEFAULT,
  AUDIT_PAGE_SIZE,
  AUDIT_PAGE_SIZES,
  AUDIT_VIEWS,
} from "../../../../shared/billingAudit";
import { RANGES } from "../reportRanges";

export const PRESETS = RANGES.filter((r) => r.range && !r.openOnly);
const RANGE_KEYS = ["from", "to", "from_time", "to_time"];

const BILL_FILTERS = {
  kind: "",
  group: "",
  document: "",
  status: "",
  payment: "",
  category: "",
  sub_category: "",
  consultant: "",
  created_by: "",
  finalised_by: "",
  payer: "",
  claim: "",
  mode: "",
  bill_no: "",
  min: "",
  max: "",
  sort: AUDIT_BILL_SORT_DEFAULT,
};

const ITEM_FILTERS = {
  item: "",
  kind: "",
  group: "",
  subgroup: "",
  source: "",
  doctor: "",
  document: "",
  status: "",
  category: "",
  sub_category: "",
  min: "",
  max: "",
  sort: "newest",
};

export const FILTERS_OF = { bills: BILL_FILTERS, items: ITEM_FILTERS };

export function readState(params, today) {
  const view = AUDIT_VIEWS.includes(params.get("view")) ? params.get("view") : "bills";
  const preset = PRESETS.find((r) => r.key === "month").range(today);
  const blank = FILTERS_OF[view];
  const filters = Object.fromEntries(
    Object.keys(blank).map((key) => [key, params.get(key) ?? blank[key]]),
  );
  const size = Number(params.get("page_size"));
  return {
    view,
    q: params.get("q") ?? "",
    from: params.get("from") ?? preset.from,
    to: params.get("to") ?? preset.to,
    from_time: params.get("from_time") ?? "",
    to_time: params.get("to_time") ?? "",
    filters,
    page: Math.max(1, Number(params.get("page")) || 1),
    page_size: AUDIT_PAGE_SIZES.includes(size) ? size : AUDIT_PAGE_SIZE,
  };
}

export function writeState(state) {
  const next = new URLSearchParams();
  next.set("view", state.view);
  for (const key of ["q", ...RANGE_KEYS]) if (state[key]) next.set(key, state[key]);
  const blank = FILTERS_OF[state.view];
  for (const [key, value] of Object.entries(state.filters)) {
    if (value !== "" && value !== blank[key]) next.set(key, value);
  }
  if (state.page > 1) next.set("page", String(state.page));
  if (state.page_size !== AUDIT_PAGE_SIZE) next.set("page_size", String(state.page_size));
  return next;
}

export function amountProblem({ min, max }) {
  const lo = min === "" ? null : Number(min);
  const hi = max === "" ? null : Number(max);
  if (
    (lo !== null && (!Number.isFinite(lo) || lo < 0)) ||
    (hi !== null && (!Number.isFinite(hi) || hi < 0))
  ) {
    return "Enter amounts as positive numbers, like 500 or 1250.50";
  }
  if (lo !== null && hi !== null && lo > hi) return "The smallest amount is more than the largest";
  return null;
}

export const DEFAULT_PATIENT_SORT = "last_visit_desc";
export const NEWEST_PATIENT_SORT = "registered_desc";
export const DEFAULT_PATIENT_PAGE_SIZE = 25;

export const PATIENT_SORTS = [
  { value: NEWEST_PATIENT_SORT, label: "Registered: newest first" },
  { value: "registered_asc", label: "Registered: oldest first" },
  { value: DEFAULT_PATIENT_SORT, label: "Last visit: newest first" },
  { value: "last_visit_asc", label: "Last visit: oldest first" },
  { value: "name_asc", label: "Name: A to Z" },
  { value: "name_desc", label: "Name: Z to A" },
  { value: "age_asc", label: "Age: youngest first" },
  { value: "age_desc", label: "Age: oldest first" },
  { value: "visits_desc", label: "Visits: most first" },
  { value: "visits_asc", label: "Visits: fewest first" },
];

export const PATIENT_PERIODS = ["today", "week", "month"];

export const SEX_OPTIONS = ["Male", "Female", "Other"].map((value) => ({ value, label: value }));

export const VISIT_COUNT_OPTIONS = [
  { value: "none", label: "No visits yet" },
  { value: "one", label: "1 visit" },
  { value: "few", label: "2 to 5 visits" },
  { value: "many", label: "6 or more visits" },
];

export const NOT_SEEN_OPTIONS = [
  { value: "3", label: "Not seen for 3 months" },
  { value: "6", label: "Not seen for 6 months" },
  { value: "12", label: "Not seen for 12 months" },
];

export const BLOCKED_OPTIONS = [
  { value: "no", label: "Not blocked" },
  { value: "yes", label: "Blocked" },
];

export const NO_SCHEME = "none";
export const MAX_FILTER_AGE = 120;
export const DIAGNOSIS_MAX = 100;

export const EMPTY_PATIENT_FILTERS = {
  sex: "",
  age_min: "",
  age_max: "",
  scheme: "",
  diagnosis: "",
  visits: "",
  not_seen: "",
  visited_from: "",
  visited_to: "",
  registered_from: "",
  registered_to: "",
  blocked: "",
};

const inOrder = (filters, from, to, isAfter) =>
  filters[from] && filters[to] && isAfter(filters[from], filters[to])
    ? { ...filters, [from]: filters[to], [to]: filters[from] }
    : filters;

export function tidyPatientFilters(filters) {
  const trimmed = { ...EMPTY_PATIENT_FILTERS, ...filters, diagnosis: filters.diagnosis.trim() };
  const ages = inOrder(trimmed, "age_min", "age_max", (a, b) => Number(a) > Number(b));
  const visited = inOrder(ages, "visited_from", "visited_to", (a, b) => a > b);
  return inOrder(visited, "registered_from", "registered_to", (a, b) => a > b);
}

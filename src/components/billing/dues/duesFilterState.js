export const NO_FILTERS = {
  q: "",
  from: "",
  to: "",
  age: "",
  category: "",
  sub_category: "",
  min: "",
  max: "",
  pay_later: "",
  sort: "oldest",
};

const OUTSIDE_POPOVER = new Set(["q", "age", "sort"]);
const KEYS = Object.keys(NO_FILTERS);

export const activeFilters = (filters) =>
  KEYS.filter((key) => !OUTSIDE_POPOVER.has(key) && filters[key]).length;

export const isCleared = (filters) => KEYS.every((key) => filters[key] === NO_FILTERS[key]);

export const isNarrowed = (filters) => KEYS.some((key) => key !== "sort" && filters[key]);

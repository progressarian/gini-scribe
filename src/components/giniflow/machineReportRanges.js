import { OPD_PRESETS } from "../reports/opd/opdFilters";

const YEAR = {
  key: "year",
  label: "This year",
  range: (today) => ({ from: `${today.slice(0, 4)}-01-01`, to: today }),
};

export const MACHINE_REPORT_RANGES = ["today", "week", "month", "last_month", "year", "custom"].map(
  (key) => (key === YEAR.key ? YEAR : OPD_PRESETS.find((preset) => preset.key === key)),
);

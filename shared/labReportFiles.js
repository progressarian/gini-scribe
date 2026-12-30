export const LAB_REPORT_SEARCH_MAX = 80;

const FILE_NAMES = {
  overview: "overview",
  tests: "revenue-by-test",
  details: "details",
  workload: "workload",
  categories: "by-category",
  consultants: "by-consultant",
  tat: "turnaround",
};

export const labReportFileName = (key, { from, to }) =>
  `lab-${FILE_NAMES[key] ?? "report"}-${from}-to-${to}.xlsx`;

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const HELPER = "shared/dateFormat.js";
const FOLDERS = ["src", "shared", "server"];
const SKIPPED = [
  HELPER,
  "server/scripts/",
  "server/migrations/",
  "server/services/agent/",
  "server/services/healthray/",
];

const MONTH_LIST = /\[\s*"Jan(uary)?",\s*"Feb(ruary)?"/i;

const RULES = [
  {
    message: 'Use the DatePicker component instead of type="date"',
    pattern: /type="date"|input\([^)]*type: "date"/g,
    allowed: ["src/components/ui/CustomCalendar.jsx"],
  },
  {
    message: "Use shared/dateFormat.js instead of toLocaleDateString",
    pattern: /toLocaleDateString\((?!\s*"en-CA")/g,
    allowed: [
      "server/services/analytics/render/dmScorecard.js",
      "src/components/giniflow/NextVisitPicker.jsx",
      "src/pages/giniflow/consult/testSearch.js",
    ],
  },
  {
    message: "Use shared/dateFormat.js instead of toLocaleString for dates",
    pattern: /toLocaleString\([^)]*(?:dateStyle|month:|day:)/g,
    allowed: [],
  },
  {
    message: "Use shared/dateFormat.js instead of dateStyle",
    pattern: /dateStyle:/g,
    allowed: [],
  },
  {
    message: "Use shared/dateFormat.js instead of a new list of months",
    pattern: new RegExp(MONTH_LIST, "gi"),
    allowed: [
      "server/crm/progress.js",
      "server/services/pharmacy/sheetValues.js",
      "shared/billingDashboardText.js",
      "src/companion/DatePicker.jsx",
      "src/components/DatePicker.jsx",
      "src/components/crm/progress/progressText.js",
      "src/components/giniflow/FollowUpCalendar.jsx",
      "src/components/ui/CustomCalendar.jsx",
      "src/utils/typedDate.js",
    ],
  },
  {
    message: "Excel dates must use dd/mmm/yyyy",
    pattern: /numFmt[:=\s]+"d{1,2}[- ]m+[- ]y+"/g,
    allowed: [],
  },
];

const files = execFileSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard", ...FOLDERS],
  { encoding: "utf8" },
)
  .split("\n")
  .filter((file) => /\.(js|jsx|mjs|cjs)$/.test(file))
  .filter((file) => !SKIPPED.some((path) => file.startsWith(path)));

const lineOf = (text, index) => text.slice(0, index).split("\n").length;

const problems = files.flatMap((file) => {
  const text = readFileSync(file, "utf8");
  return RULES.filter((rule) => !rule.allowed.includes(file)).flatMap((rule) =>
    [...text.matchAll(rule.pattern)].map(
      (match) => `${file}:${lineOf(text, match.index)}  ${rule.message}`,
    ),
  );
});

if (problems.length) {
  console.error(problems.join("\n"));
  console.error(
    `\n${problems.length} date format problem${problems.length === 1 ? "" : "s"} found.`,
  );
  process.exit(1);
}
console.log(`Date format check passed (${files.length} files).`);

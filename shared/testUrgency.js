export const TEST_URGENCY = [
  { key: "today", label: "Today", sub: "lab now" },
  { key: "tomorrow", label: "Tomorrow", sub: "reception" },
  { key: "next_visit", label: "Next visit", sub: "with the follow-up" },
];

export const TEST_URGENCY_VALUES = TEST_URGENCY.map((u) => u.key);

export const testUrgencyLabel = (key) =>
  TEST_URGENCY.find((u) => u.key === key)?.label || String(key || "").replace(/_/g, " ");

const NON_TESTS = new Set(["age", "patient age", "sex", "gender", "name", "patient name"]);

export const nonTestPredicate = (expr) =>
  `lower(btrim(${expr})) NOT IN (${[...NON_TESTS].map((n) => `'${n}'`).join(", ")})`;

import { flattenName } from "../giniflow/labResultRules.js";
import { testIdFinder } from "../giniflow/labResultDrafts.js";
import { isGroupNamed, withSubcategories } from "./labSubcategories.js";

export const rowCount = (sections) => sections.reduce((sum, { rows }) => sum + rows.length, 0);

function withSharedRows(sections, groups) {
  const testIdOf = testIdFinder(groups);
  const known = sections.flatMap(({ groupName, rows }) =>
    rows
      .filter((row) => !row.shared)
      .map((row) => ({ row, testId: testIdOf(row.name, groupName) })),
  );
  const filled = sections.map((section) => ({ ...section }));
  for (const group of groups) {
    const { test, params } = group;
    const section = filled.find(({ groupName }) => isGroupNamed(group, groupName));
    const own = new Set(
      (section?.rows || []).flatMap((row) => [
        testIdOf(row.name, section.groupName),
        flattenName(row.name),
      ]),
    );
    const wanted = new Set(
      params
        .filter((param) => param.testId && !param.isGroup)
        .map((param) => String(param.testId))
        .filter((testId) => !own.has(testId)),
    );
    const shared = known
      .filter(({ row, testId }) => {
        if (!wanted.has(testId) || own.has(flattenName(row.name))) return false;
        return wanted.delete(testId);
      })
      .map(({ row }) => ({ ...row, shared: true }));
    if (!shared.length) continue;
    if (section) section.rows = [...shared, ...section.rows];
    else filled.push({ groupName: test, rows: shared });
  }
  return filled;
}

export function printedSections(sections, groups) {
  const hidden = new Set(
    groups
      .flatMap(({ params }) => params)
      .filter((param) => param.testId && param.printOnReport === false)
      .map((param) => String(param.testId)),
  );
  const testIdOf = testIdFinder(groups);
  const printed = withSharedRows(sections, groups)
    .map((section) => ({
      ...section,
      rows: section.rows.filter((row) => !hidden.has(testIdOf(row.name, section.groupName))),
    }))
    .filter(({ rows }) => rows.length);
  return withSubcategories(printed, groups);
}

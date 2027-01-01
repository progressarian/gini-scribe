import { categoryName, headingsOf } from "../../../shared/labHeadings.js";
import { flattenName } from "../giniflow/labResultRules.js";
import { testIdFinder } from "../giniflow/labResultDrafts.js";

export const isGroupNamed = ({ test, params }, name) =>
  [test, ...params.map((param) => param.panelName)].some(
    (known) => flattenName(known) === flattenName(name),
  );

const headingFor = (param, category) =>
  category
    ? { category, ...categoryName(param.testName) }
    : { category, department: null, title: param.testName };

const withoutRepeats = (headings, groupName) =>
  headings.filter(
    ({ title }, at) => flattenName(title) !== flattenName(headings[at - 1]?.title ?? groupName),
  );

function placesIn({ params }, groupName) {
  const heads = headingsOf(params);
  const places = new Map();
  params.forEach((param, place) => {
    if (param.isGroup || !param.testId) return;
    const headings = heads[place].owners
      .filter((owner) => params[owner].printOnReport !== false)
      .map((owner) => headingFor(params[owner], heads[owner].category));
    places.set(String(param.testId), { place, headings: withoutRepeats(headings, groupName) });
  });
  return places;
}

export function withSubcategories(sections, groups) {
  const testIdOf = testIdFinder(groups);
  return sections.map((section) => {
    const group = groups.find((item) => isGroupNamed(item, section.groupName));
    if (!group) return section;
    const places = placesIn(group, section.groupName);
    return {
      ...section,
      rows: section.rows.map((row) => ({
        ...row,
        ...places.get(testIdOf(row.name, section.groupName)),
      })),
    };
  });
}

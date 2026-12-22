import { getLabCanonical } from "../../utils/labCanonical.js";

export const flattenName = (name) =>
  String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

export const canonicalOf = (name, unit) =>
  getLabCanonical(name, unit) || name.toLowerCase().replace(/\s+/g, "_");

const plainName = (name) =>
  String(name || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

export const isMeasured = (param) => !param.isGroup && !param.calculated;

const namesOn = (results) =>
  new Set(results.flatMap((r) => [plainName(r.testName), r.canonicalName].filter(Boolean)));

const matchesParam = (names) => (param) =>
  names.has(plainName(param.testName)) || names.has(canonicalOf(param.testName, param.unit));

const isCatalogued = ({ params }) =>
  params.some(isMeasured) && params.every((param) => param.fromCatalog);

export function neededParams({ params }) {
  const measured = params.filter(isMeasured);
  const required = measured.filter((param) => param.required);
  return required.length ? required : measured;
}

export function resultsForTest(group, results) {
  if (isCatalogued(group)) {
    return results.filter((result) => {
      const matches = matchesParam(namesOn([result]));
      return group.params.some(matches);
    });
  }
  const wanted = new Set(
    [group.test, ...group.params.flatMap((p) => [p.testName, p.canonicalName])]
      .filter(Boolean)
      .map(flattenName),
  );
  return results.filter((result) =>
    [result.testName, result.canonicalName, result.panelName]
      .filter(Boolean)
      .some((name) => wanted.has(flattenName(name))),
  );
}

export function missingValues(group, results) {
  if (group.asFile) return ["Report file"];
  if (!isCatalogued(group)) return resultsForTest(group, results).length ? [] : [group.test];
  const isIn = matchesParam(namesOn(results));
  return neededParams(group)
    .filter((param) => !isIn(param))
    .map((param) => param.testName);
}

export const valueCount = (group) =>
  !group.asFile && isCatalogued(group) ? neededParams(group).length : 1;

export function waitingTests(groups, results) {
  if (groups.length === 1 && results.length && !isCatalogued(groups[0])) return [];
  return groups.filter((g) => missingValues(g, results).length).map((g) => g.test);
}

export function everyValueIn(groups, results) {
  const flat = new Set(
    results.flatMap((r) => [r.testName, r.canonicalName].filter(Boolean).map(flattenName)),
  );
  const guessedIn = (param) =>
    flat.has(flattenName(param.testName)) ||
    Boolean(param.canonicalName && flat.has(flattenName(param.canonicalName)));
  return (
    groups.length > 0 &&
    groups.every((group) => {
      if (group.asFile || !group.params.length) return false;
      return isCatalogued(group)
        ? !missingValues(group, results).length
        : group.params.every(guessedIn);
    })
  );
}

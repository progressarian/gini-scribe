import { MASKED_VALUE } from "../../../../shared/labBridge";
import { formulaInputs } from "../../../../shared/labFormula";

export const nameKey = (name) =>
  String(name || "")
    .trim()
    .toLowerCase();

export const fieldKey = (row) =>
  row.testId ? `id:${row.testId}` : `name:${nameKey(row.testName)}|${nameKey(row.panelName)}`;

export const savedValue = (r) => (r.value != null ? String(r.value) : r.valueText || "");

export const typedValue = (row) =>
  String(row.value ?? "").trim() || String(row.valueText ?? "").trim();

export const hasReading = (row) => {
  const text = typedValue(row);
  return text !== "" && !MASKED_VALUE.test(text);
};

const isTucked = (row) => row.skippable && !hasReading(row);

export const tuckEmpty = (rows) => ({
  rows: rows.filter((row) => !isTucked(row)),
  rest: rows.filter(isTucked),
});

const measuredIn = (params) => params.filter((param) => !param.isGroup && !param.calculated);

export const skippableIn = (params) => {
  const measured = measuredIn(params);
  const optional = measured.filter((param) => param.required === false);
  return new Set(optional.length < measured.length ? optional : []);
};

export const sameValue = (a, b) => {
  const x = String(a ?? "").trim();
  const y = String(b ?? "").trim();
  return x === y || (x !== "" && y !== "" && Number(x) === Number(y));
};

export function keepWorkedOut(rows, savedResults) {
  const rowOf = new Map(rows.filter((row) => row.testId).map((row) => [String(row.testId), row]));
  const savedOf = new Map(
    savedResults
      .filter((result) => result.testId)
      .map((result) => [String(result.testId), savedValue(result)]),
  );
  const isUntouched = (id, seen = new Set()) => {
    if (seen.has(id)) return true;
    seen.add(id);
    const row = rowOf.get(id);
    if (row?.formula)
      return formulaInputs(row.formula).every((input) => isUntouched(String(input), seen));
    return sameValue(row ? typedValue(row) : "", savedOf.get(id));
  };
  return rows.map((row) => {
    const saved = row.formula && typedValue(row) === "" ? savedOf.get(String(row.testId)) : null;
    return saved && isUntouched(String(row.testId)) ? { ...row, value: saved } : row;
  });
}

export const WAITING = { machine: "machine", typed: "typed" };

const sameField = (a, b) =>
  a.testId && b.testId
    ? String(a.testId) === String(b.testId)
    : nameKey(a.testName) === nameKey(b.testName) &&
      (!a.panelName || !b.panelName || nameKey(a.panelName) === nameKey(b.panelName));

export function valuesInLab({ results = [], lab }) {
  if (!lab) return results;
  const waiting = [
    ...lab.typed.map((row) => ({ ...row, id: `typed:${fieldKey(row)}`, waiting: WAITING.typed })),
    ...lab.machine.map((result) => ({
      ...result,
      id: `machine:${result.id}`,
      value: result.text,
      waiting: WAITING.machine,
      machineResult: result,
    })),
  ];
  const kept = [...results];
  const replaced = waiting.map((item) => {
    const at = kept.findIndex((result) => sameField(item, result));
    if (at < 0) return item;
    const [old] = kept.splice(at, 1);
    return { ...item, replaces: old.id, panelName: item.panelName || old.panelName };
  });
  return [...kept.filter((result) => !lab.clearedIds.includes(result.id)), ...replaced];
}

export function matchSaved(rows, results = []) {
  const byName = new Map();
  for (const row of rows) {
    if (row.isGroup) continue;
    const name = nameKey(row.testName);
    const fields = byName.get(name) || byName.set(name, new Map()).get(name);
    const key = fieldKey(row);
    const panels = fields.get(key) || fields.set(key, new Set()).get(key);
    panels.add(nameKey(row.panelName));
  }
  const matched = new Map();
  const unmatched = [];
  const testIds = new Set(rows.filter((row) => row.testId).map(fieldKey));
  for (const result of results || []) {
    const byId = result.testId ? `id:${result.testId}` : null;
    if (byId && testIds.has(byId) && !matched.has(byId)) {
      matched.set(byId, result);
      continue;
    }
    const fields = byName.get(nameKey(result.testName));
    const own = [...(fields || [])].find(
      ([key, panels]) => !matched.has(key) && panels.has(nameKey(result.panelName)),
    );
    if (own) matched.set(own[0], result);
    else unmatched.push(result);
  }
  const leftover = unmatched.filter((result) => {
    const fields = [...(byName.get(nameKey(result.testName)) || [])];
    const elsewhere = fields.some(([, panels]) => panels.has(nameKey(result.panelName)));
    const free = elsewhere ? null : fields.find(([key]) => !matched.has(key));
    if (free) matched.set(free[0], result);
    return !free;
  });
  return { matched, leftover };
}

export const setField = (rows, target, next) => {
  const shared = target.testId ? fieldKey(target) : null;
  return rows.map((row) =>
    row === target || (shared && !row.isGroup && fieldKey(row) === shared)
      ? { ...row, ...next }
      : row,
  );
};

export const withTypedTwin = (row, rows) => {
  const twin = row.testId && rows.find((other) => fieldKey(other) === fieldKey(row));
  return twin ? { ...row, value: twin.value, valueText: twin.valueText } : row;
};

export function headingsOf(rows) {
  const depthOf = (row) => row.depth || 0;
  const nested = [];
  let category = null;
  return rows.map((row, at) => {
    const next = rows[at + 1];
    if (row.isGroup && depthOf(row) === 0 && (!next || depthOf(next) === 0)) {
      category = at;
      nested.length = 0;
      return { category: true, owners: [] };
    }
    while (nested.length && depthOf(row) <= depthOf(rows[nested[nested.length - 1]])) nested.pop();
    const owners = category === null ? [...nested] : [category, ...nested];
    if (row.isGroup) nested.push(at);
    return { category: false, owners };
  });
}

export function uniqueFields(rows) {
  const seen = new Set();
  return rows.filter((row) => {
    if (!row.testId) return true;
    const key = fieldKey(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const withResult = (row, result) => ({ ...row, value: savedValue(result), valueText: "" });

export const fillSaved = (rows, results) => {
  const { matched, leftover } = matchSaved(rows, results);
  return {
    rows: rows.map((row) => {
      const result = row.isGroup ? null : matched.get(fieldKey(row));
      return result ? withResult(row, result) : row;
    }),
    leftover,
  };
};

export const inPlace = (rows) =>
  [...rows].sort(
    (a, b) => (a.place ?? Number.MAX_SAFE_INTEGER) - (b.place ?? Number.MAX_SAFE_INTEGER),
  );

export function mergeArrived({ rows, rest, before, after, toRow }) {
  const was = matchSaved(rows, before).matched;
  const { matched, leftover } = matchSaved(rows, after);
  const merged = rows.map((row) => {
    const result = row.isGroup ? null : matched.get(fieldKey(row));
    const previous = row.isGroup ? null : was.get(fieldKey(row));
    if (!result)
      return previous?.waiting === WAITING.machine ? { ...row, value: "", valueText: "" } : row;
    if (result.waiting === WAITING.machine) return withResult(row, result);
    const old = previous ? savedValue(previous) : "";
    if (old === savedValue(result)) return row;
    const typed = typedValue(row);
    return !typed || typed === old ? withResult(row, result) : row;
  });
  const known = new Map((before || []).map((r) => [r.id, savedValue(r)]));
  const fresh = leftover.filter((r) => known.get(r.id) !== savedValue(r));
  const optional = matchSaved(rest, fresh);
  const waiting = matchSaved(rest, leftover).matched;
  const isPicked = (row) => {
    const result = row.isGroup ? null : optional.matched.get(fieldKey(row));
    return Boolean(result) && !isTucked(withResult(row, result));
  };
  const picked = rest.filter(isPicked);
  const lostReading = (row) => {
    const result = matched.get(fieldKey(row));
    return isTucked(row) && Boolean(result) && known.get(result.id) !== savedValue(result);
  };
  return {
    rows: inPlace([
      ...merged.filter((row) => !lostReading(row)),
      ...picked.map((row) => withResult(row, optional.matched.get(fieldKey(row)))),
      ...optional.leftover.map(toRow),
    ]),
    rest: [
      ...rest
        .filter((row) => !picked.includes(row))
        .map((row) => {
          if (!row.skippable) return row;
          const result = waiting.get(fieldKey(row));
          return result ? withResult(row, result) : { ...row, value: "", valueText: "" };
        }),
      ...merged.filter(lostReading),
    ],
  };
}

export function pickedToApprove(values, ticks) {
  const byKey = new Map(values.map((value) => [value.key, value]));
  const inputsOf = (value) => value.inputs.filter((key) => byKey.has(key));
  const isPicked = (value, seen = new Set()) => {
    if (seen.has(value.key)) return true;
    seen.add(value.key);
    const inputs = inputsOf(value);
    return inputs.length
      ? inputs.every((key) => isPicked(byKey.get(key), seen))
      : ticks.has(value.tick);
  };
  return new Map(
    values.map((value) => [
      value.key,
      { ...value, picked: isPicked(value), follows: inputsOf(value).length > 0 },
    ]),
  );
}

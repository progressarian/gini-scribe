import { RESERVED_CATEGORY_CODES } from "../../../shared/billingVocab.js";

export const CODE_MAX = 32;
export const LABEL_MAX = 200;
const CODE_PREFIX_MAX = 16;

export const sameText = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

const codeFrom = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

function freeCode(base, taken) {
  let code = base.slice(0, CODE_MAX);
  for (let n = 2; taken.has(code); n += 1) {
    const ending = `_${n}`;
    code = `${base.slice(0, CODE_MAX - ending.length)}${ending}`;
  }
  taken.add(code);
  return code;
}

function renamed(label, from, to) {
  if (!to) return label;
  const words = from.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const whole = new RegExp(`(?<![\\p{L}\\p{N}])${words}(?![\\p{L}\\p{N}])`, "giu");
  return label.replace(whole, () => to).slice(0, LABEL_MAX);
}

function nameProblem(sub, all) {
  if (!sub.name.trim()) return "Enter a name.";
  return all.some((other) => other !== sub && sameText(other.name, sub.name))
    ? "Two sub-categories have this name. Give each one its own."
    : "";
}

export function plannedCopy(category, activeSubs, tree, draft) {
  const taken = new Set([
    ...RESERVED_CATEGORY_CODES,
    ...tree.flatMap((top) => [top.code, ...top.sub_categories.map((sub) => sub.code)]),
  ]);
  const label = draft.label.trim();
  const typed = codeFrom(label);
  const code = draft.code ?? freeCode(typed.length >= 2 ? typed : `${category.code}_copy`, taken);
  const chosen = draft.withSubs
    ? activeSubs.filter((sub) => !draft.removed.includes(sub.code))
    : [];
  const subs = chosen.map((source) => {
    const name = draft.subNames[source.code] ?? renamed(source.label, category.label, label);
    const words = codeFrom(name) || source.code;
    const base = words.startsWith(`${code}_`)
      ? words
      : `${code.slice(0, CODE_PREFIX_MAX)}_${words}`;
    return { source, name, code: draft.subCodes[source.code] ?? freeCode(base, taken) };
  });
  return { code, subs: subs.map((sub) => ({ ...sub, problem: nameProblem(sub, subs) })) };
}

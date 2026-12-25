import { normalizeTestName } from "./testNames.js";

const MAX_TERMS = 8;
const MAX_WORDS = 6;
const FILLER = new Set(["in", "within", "for", "of", "the", "and", "with"]);
const DAY_COUNT = /\b(\d+)[\s-]*days?\b/gi;
const DAY_WORD = /^(\d+)day$/;

const singular = (word) => (/^[a-z]{2,}[^s\d]s$/i.test(word) ? word.slice(0, -1) : word);
const likeSafe = (word) => word.replace(/[\\%_]/g, (c) => `\\${c}`);
const regexSafe = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function startOf(word) {
  const days = word.match(DAY_WORD);
  if (days) return `\\m${days[1]}[\\s-]*day`;
  return /^\d+$/.test(word) ? `\\m${word}\\M` : `\\m${regexSafe(word)}`;
}

function wordsOf(term) {
  const typed = term.replace(DAY_COUNT, "$1day").split(/\s+/).filter(Boolean);
  const readable = typed.filter((word) => normalizeTestName(word));
  const kept = readable.length ? readable : typed;
  const meaningful = kept.filter((word) => !FILLER.has(word.toLowerCase()));
  return (meaningful.length ? meaningful : kept).slice(0, MAX_WORDS).map(singular);
}

export const searchTerms = (q) =>
  q
    .split(",")
    .map(wordsOf)
    .filter((words) => words.length)
    .slice(0, MAX_TERMS)
    .map((words) => ({
      words: words.map((word) => ({
        like: `%${likeSafe(word)}%`,
        flatLike: normalizeTestName(word) ? `%${normalizeTestName(word)}%` : null,
        start: startOf(word),
      })),
      phrase: normalizeTestName(words.join("")),
    }));

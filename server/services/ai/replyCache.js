import { createHash } from "node:crypto";

const TTL_MS = 6 * 60 * 60 * 1000;
const MAX_ENTRIES = 200;

const replies = new Map();

const keyOf = (feature, input) =>
  `${feature}:${createHash("sha256").update(JSON.stringify(input)).digest("hex")}`;

export function recallReply(feature, input) {
  const key = keyOf(feature, input);
  const entry = replies.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > TTL_MS) {
    replies.delete(key);
    return null;
  }
  return entry.value;
}

export function rememberReply(feature, input, value) {
  const key = keyOf(feature, input);
  replies.delete(key);
  replies.set(key, { value, at: Date.now() });
  if (replies.size > MAX_ENTRIES) replies.delete(replies.keys().next().value);
}

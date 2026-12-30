import { formatDateTime } from "../../../../shared/dateFormat.js";

export const time = (iso) => formatDateTime(iso) || "—";

export const valueText = (r) => `${r.comparator || ""}${r.value ?? "—"}`;
export const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

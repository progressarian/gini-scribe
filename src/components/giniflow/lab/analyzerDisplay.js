export const time = (iso) =>
  iso
    ? new Date(iso).toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
      })
    : "—";

export const valueText = (r) => `${r.comparator || ""}${r.value ?? "—"}`;
export const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

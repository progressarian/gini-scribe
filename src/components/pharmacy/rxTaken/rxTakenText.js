export const count = (n) => Number(n).toLocaleString("en-IN");
export const decided = (row) => row.taken + row.not_taken;
export const percent = (part, whole) => (whole ? Math.round((part / whole) * 100) : null);
export const share = (part, whole) => (whole ? `${percent(part, whole)}%` : "—");
export const errorText = (query, fallback) => query.error?.response?.data?.error ?? fallback;

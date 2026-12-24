export const FALLBACK_CATEGORY = "other";

let draftKey = 0;
export const nextKey = () => `k${(draftKey += 1)}`;

export const toDraft = (rules) => ({
  categories: rules.categories.map((c) => ({
    key: nextKey(),
    id: c.id,
    label: c.label,
    keywords: c.keywords.join(", "),
  })),
  classes: rules.classes.map((c) => ({
    key: nextKey(),
    id: c.id,
    category: c.category,
    label: c.label,
    keywords: c.keywords.join(", "),
  })),
  pins: rules.pins.map((p) => ({ key: nextKey(), ...p, position: String(p.position) })),
});

export const splitKeywords = (text) =>
  text
    .split(",")
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);

export const toPayload = (draft) => ({
  categories: draft.categories.map((c) => ({
    id: c.id || null,
    label: c.label.trim(),
    keywords: splitKeywords(c.keywords),
  })),
  classes: draft.classes.map((c) => ({
    id: c.id || null,
    category: c.category,
    label: c.label.trim(),
    keywords: splitKeywords(c.keywords),
  })),
  pins: draft.pins.map((p) => ({
    medicine: p.medicine.trim(),
    category: p.category,
    position: Number(p.position),
  })),
});

export const validate = (draft) => {
  const errors = {};
  for (const c of draft.categories) if (!c.label.trim()) errors[c.key] = "Enter a category name.";
  for (const c of draft.classes) if (!c.label.trim()) errors[c.key] = "Enter a drug class name.";
  for (const p of draft.pins) {
    const n = Number(p.position);
    if (!Number.isInteger(n) || n < 1 || n > 999)
      errors[p.key] = "Enter a position between 1 and 999.";
  }
  return errors;
};

export const swap = (list, from, to) => {
  const next = [...list];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
};

export const matchesSearch = (row, term) =>
  !term || `${row.label} ${row.keywords}`.toLowerCase().includes(term);

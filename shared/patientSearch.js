export const MIN_SEARCH_CHARS = 3;

export const isSearchable = (text) =>
  String(text ?? "")
    .split(/\s+/)
    .some((word) => word.length >= MIN_SEARCH_CHARS);

export const isUnsavedHistory = (draft) => {
  if (!draft) return false;
  const text = draft.text.trim();
  return text !== "" && text !== draft.baseText;
};

export const draftFrom = (version) => ({
  text: version?.body ?? "",
  baseText: version?.body ?? "",
  baseVersionId: version?.id ?? 0,
});

export const rebaseDraft = (draft, version) => ({
  ...draft,
  baseText: version?.body ?? "",
  baseVersionId: version?.id ?? 0,
});

export const categoryOptionsOf = (schemes) => [
  { value: "", label: "General (no category)" },
  ...schemes
    .filter((scheme) => !scheme.parent_code)
    .flatMap((top) => {
      const subs = schemes.filter((scheme) => scheme.parent_code === top.code);
      return subs.length
        ? subs.map((sub) => ({ value: sub.code, label: sub.label, group: top.label }))
        : [{ value: top.code, label: top.label }];
    }),
];

const DEPARTMENT_SEPARATOR = " · ";

export function headingsOf(rows) {
  const depthOf = (row) => row.depth || 0;
  const nested = [];
  let category = null;
  return rows.map((row, at) => {
    const next = rows[at + 1];
    if (row.isGroup && depthOf(row) === 0 && (!next || depthOf(next) === 0)) {
      category = at;
      nested.length = 0;
      return { category: true, owners: [] };
    }
    while (nested.length && depthOf(row) <= depthOf(rows[nested[nested.length - 1]])) nested.pop();
    const owners = category === null ? [...nested] : [category, ...nested];
    if (row.isGroup) nested.push(at);
    return { category: false, owners };
  });
}

export function categoryName(name) {
  const [department, ...title] = String(name || "").split(DEPARTMENT_SEPARATOR);
  return title.length
    ? { department, title: title.join(DEPARTMENT_SEPARATOR) }
    : { department: null, title: department };
}

export function rowsBySubcategory(rows, show) {
  if (!show) return rows.map(({ headings: _headings, ...row }) => row);
  if (!rows.some((row) => row.headings?.length)) return rows;
  return [...rows].sort((a, b) => (a.place ?? -1) - (b.place ?? -1));
}

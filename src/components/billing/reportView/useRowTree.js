import { useMemo, useState } from "react";

function withPaths(rows) {
  const trail = [];
  return rows.map((row, index) => {
    const depth = row.depth ?? 0;
    trail.length = Math.max(0, depth - 1);
    const path = [...trail, `${row.code ?? ""}:${row.label ?? ""}`];
    if (depth) trail.push(path[path.length - 1]);
    return {
      row,
      index,
      id: JSON.stringify(path),
      parents: path.slice(0, -1).map((_, i) => JSON.stringify(path.slice(0, i + 1))),
      isParent: depth > 0 && (rows[index + 1]?.depth ?? 0) > depth,
    };
  });
}

export default function useRowTree(rows) {
  const [closed, setClosed] = useState(() => new Set());
  const nodes = useMemo(() => withPaths(rows), [rows]);
  const parentIds = useMemo(() => nodes.filter((n) => n.isParent).map((n) => n.id), [nodes]);
  const toggle = (id) =>
    setClosed((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const anyOpen = parentIds.some((id) => !closed.has(id));
  return {
    nested: parentIds.length > 0,
    visible: nodes.filter((n) => !n.parents.some((id) => closed.has(id))),
    isOpen: (id) => !closed.has(id),
    toggle,
    anyOpen,
    toggleAll: () => setClosed(new Set(anyOpen ? parentIds : [])),
  };
}

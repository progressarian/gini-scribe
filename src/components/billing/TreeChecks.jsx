import { useId, useState } from "react";

const markMixed = (on, some) => (input) => {
  if (input) input.indeterminate = !on && some;
};

export const treeToggle = {
  all(nodes, chosen) {
    const every = nodes.every((n) => chosen.includes(n.value));
    return every ? [] : nodes.map((n) => n.value);
  },
  parent(node, chosen) {
    const kids = new Set((node.children ?? []).map((c) => c.value));
    const rest = chosen.filter((v) => v !== node.value && !kids.has(v));
    return chosen.includes(node.value) ? rest : [...rest, node.value];
  },
  child(node, child, chosen) {
    if (chosen.includes(node.value)) {
      const siblings = node.children.filter((c) => c.value !== child.value).map((c) => c.value);
      return [...chosen.filter((v) => v !== node.value && !siblings.includes(v)), ...siblings];
    }
    return chosen.includes(child.value)
      ? chosen.filter((v) => v !== child.value)
      : [...chosen, child.value];
  },
};

function TreeNode({ node, chosen, onChange }) {
  const kids = node.children ?? [];
  const on = chosen.includes(node.value);
  const picked = kids.filter((c) => chosen.includes(c.value)).length;
  const [open, setOpen] = useState(picked > 0);
  const bodyId = useId();

  return (
    <li className="tree-checks__node">
      <div className="tree-checks__row">
        {kids.length ? (
          <button
            type="button"
            className="tree-checks__toggle"
            aria-expanded={open}
            aria-controls={bodyId}
            aria-label={`${open ? "Hide" : "Show"} ${node.aria ?? node.label} subgroups`}
            onClick={() => setOpen((o) => !o)}
          >
            <span className="tree-checks__chev" aria-hidden="true" />
          </button>
        ) : (
          <span className="tree-checks__spacer" aria-hidden="true" />
        )}
        <label className="tree-checks__label">
          <input
            type="checkbox"
            aria-label={node.aria ?? node.label}
            checked={on}
            ref={markMixed(on, picked > 0)}
            onChange={() => onChange(treeToggle.parent(node, chosen))}
          />
          {node.label}
        </label>
        {kids.length ? (
          <span className="tree-checks__count">
            {on ? "all" : picked ? `${picked} of ${kids.length}` : kids.length}
          </span>
        ) : null}
      </div>
      {kids.length ? (
        <ul id={bodyId} className="tree-checks__kids" hidden={!open}>
          {kids.map((child) => (
            <li key={child.value}>
              <label className="tree-checks__label">
                <input
                  type="checkbox"
                  aria-label={child.aria ?? child.label}
                  checked={on || chosen.includes(child.value)}
                  onChange={() => onChange(treeToggle.child(node, child, chosen))}
                />
                {child.label}
              </label>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export default function TreeChecks({ legend, hint, nodes, chosen, onChange, allLabel }) {
  const allOn = nodes.length > 0 && nodes.every((n) => chosen.includes(n.value));
  const flat = nodes.every((n) => !n.children?.length);
  return (
    <fieldset className="disc-checks">
      <legend>{legend}</legend>
      {hint ? <small className="flow-muted">{hint}</small> : null}
      <div className={`disc-checks__scroll tree-checks${flat ? " tree-checks--flat" : ""}`}>
        <div className="tree-checks__head">
          <label className="tree-checks__label">
            <input
              type="checkbox"
              checked={allOn}
              ref={markMixed(allOn, chosen.length > 0)}
              disabled={!nodes.length}
              onChange={() => onChange(treeToggle.all(nodes, chosen))}
            />
            {allLabel ?? "Select all"}
          </label>
          {chosen.length ? (
            <button type="button" className="tree-checks__clear" onClick={() => onChange([])}>
              Clear
            </button>
          ) : null}
        </div>
        <ul className="tree-checks__list">
          {nodes.map((node) => (
            <TreeNode key={node.value} node={node} chosen={chosen} onChange={onChange} />
          ))}
        </ul>
      </div>
    </fieldset>
  );
}

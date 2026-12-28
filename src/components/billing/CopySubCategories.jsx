import { useId } from "react";
import { X } from "lucide-react";
import Checkbox from "../ui/Checkbox.jsx";
import { LABEL_MAX } from "./copyCategoryDraft";

export default function CopySubCategories({
  total,
  subs,
  removed,
  showCodes,
  onToggle,
  onRename,
  onRemove,
}) {
  const id = useId();
  const remove = (sub) => {
    onRemove(sub.source.code);
    document.getElementById(`${id}-all`)?.focus();
  };
  return (
    <section className="bill-copy-subs" aria-labelledby={`${id}-title`}>
      <div className="bill-copy-subs__head">
        <label className="fset__check" htmlFor={`${id}-all`}>
          <Checkbox
            id={`${id}-all`}
            checked={subs.length > 0}
            indeterminate={removed > 0}
            onChange={onToggle}
          />
          <span id={`${id}-title`}>Copy sub-categories</span>
        </label>
        <span className="fset__count">
          {subs.length} of {total}
        </span>
        {removed ? (
          <button
            type="button"
            className="flow-btn flow-btn-ghost flow-btn-mini"
            onClick={() => onToggle(true)}
          >
            Put back {removed}
          </button>
        ) : null}
      </div>
      {subs.length ? (
        <ul className="bill-copy-subs__list">
          {subs.map((sub) => {
            const field = `${id}-${sub.source.code}`;
            return (
              <li key={sub.source.code} className="bill-copy-subs__row">
                <label htmlFor={field}>Copy of {sub.source.label}</label>
                <input
                  id={field}
                  className="jb-assign"
                  maxLength={LABEL_MAX}
                  value={sub.name}
                  aria-invalid={Boolean(sub.problem)}
                  aria-describedby={sub.problem ? `${field}-error` : undefined}
                  onChange={(e) => onRename(sub.source.code, e.target.value)}
                />
                <button
                  type="button"
                  className="flow-btn flow-btn-ghost bill-copy-subs__remove"
                  aria-label={`Don't copy ${sub.source.label}`}
                  title={`Don't copy ${sub.source.label}`}
                  onClick={() => remove(sub)}
                >
                  <X size={16} aria-hidden="true" />
                </button>
                {sub.problem ? (
                  <p id={`${field}-error`} className="bill-dialog__error" role="alert">
                    {sub.problem}
                  </p>
                ) : showCodes ? (
                  <small>Code: {sub.code}</small>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

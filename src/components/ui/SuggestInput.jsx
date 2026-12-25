import { useId, useRef, useState } from "react";
import AnchoredPopover from "./AnchoredPopover.jsx";
import "./Dropdown.css";

export default function SuggestInput({ value, options, onCommit, ariaLabel, ...rest }) {
  const [draft, setDraft] = useState(value);
  const [shownValue, setShownValue] = useState(value);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(false);
  const [active, setActive] = useState(-1);
  const anchorRef = useRef(null);
  const listId = useId();

  if (value !== shownValue) {
    setShownValue(value);
    setDraft(value);
  }

  const query = typed ? draft.trim().toLowerCase() : "";
  const matches = options.filter((option) => option.toLowerCase().includes(query));
  const showing = open && matches.length > 0;

  const close = () => {
    setOpen(false);
    setActive(-1);
  };

  const show = () => {
    setTyped(false);
    setOpen(true);
  };

  const pick = (option) => {
    setDraft(option);
    close();
  };

  const onKeyDown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!showing) return show();
      const step = e.key === "ArrowDown" ? 1 : -1;
      const from = active < 0 && step < 0 ? 0 : active;
      return setActive((from + step + matches.length) % matches.length);
    }
    if (e.key === "Escape" && showing) {
      e.preventDefault();
      return close();
    }
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (showing && active >= 0) pick(matches[active]);
    else e.currentTarget.blur();
  };

  return (
    <>
      <input
        {...rest}
        ref={anchorRef}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-expanded={showing}
        aria-controls={showing ? listId : undefined}
        aria-activedescendant={showing && active >= 0 ? `${listId}-${active}` : undefined}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          setTyped(true);
          setOpen(true);
          setActive(-1);
        }}
        onClick={show}
        onKeyDown={onKeyDown}
        onBlur={() => {
          close();
          onCommit(draft.trim());
        }}
      />
      {showing && (
        <AnchoredPopover anchorRef={anchorRef} minWidth gap={4}>
          <div className="doc-dd__list" role="listbox" id={listId} aria-label={ariaLabel}>
            {matches.map((option, index) => (
              <button
                key={option}
                id={`${listId}-${index}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={index === active}
                className={`doc-dd__item ${index === active ? "doc-dd__item--active" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(option)}
              >
                <span className="doc-dd__item-label">{option}</span>
              </button>
            ))}
          </div>
        </AnchoredPopover>
      )}
    </>
  );
}

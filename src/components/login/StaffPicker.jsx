import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import AnchoredPopover from "../ui/AnchoredPopover.jsx";
import { groupStaff, searchGroups } from "./staffGroups.js";
import "./StaffPicker.css";

export default function StaffPicker({
  id,
  staff,
  value,
  onChange,
  loading = false,
  failed = false,
  onRetry,
  invalid = false,
  describedBy,
  inputRef,
}) {
  const listId = `${useId()}-list`;
  const fieldRef = useRef(null);
  const listRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const groups = useMemo(() => groupStaff(staff), [staff]);
  const selected = groups.flatMap((group) => group.people).find((person) => person.id === value);
  const searching = Boolean(query.trim());
  const shownGroups = searching ? searchGroups(groups, query) : groups;
  const people = shownGroups.flatMap((group) => group.people);
  const activeIndex = Math.min(active, people.length - 1);
  const optionId = (index) => `${listId}-${index}`;

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  const show = () => {
    if (open) return;
    const everyone = groups.flatMap((group) => group.people);
    setQuery("");
    setActive(Math.max(everyone.indexOf(selected), 0));
    setOpen(true);
  };

  const search = (text) => {
    setQuery(text);
    setActive(0);
    setOpen(true);
  };

  const choose = (person) => {
    setOpen(false);
    onChange(person.id);
  };

  const onKeyDown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return show();
      if (!people.length) return;
      const delta = e.key === "ArrowDown" ? 1 : -1;
      return setActive((activeIndex + delta + people.length) % people.length);
    }
    if (!open) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (people[activeIndex]) choose(people[activeIndex]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    }
  };

  const listFailed = failed && !groups.length;
  const statusText = () => {
    if (loading) return "Loading staff…";
    if (listFailed) return "Unable to load the staff list.";
    if (!groups.length) return "No active staff accounts found. Contact an administrator.";
    if (searching && !people.length)
      return `No one matches “${query.trim()}”. Check the spelling or clear it to see everyone.`;
    return "";
  };
  const status = statusText();

  return (
    <div className="staff-picker" ref={fieldRef}>
      <Search className="staff-picker__icon" size={16} aria-hidden="true" />
      <input
        id={id}
        ref={inputRef}
        type="text"
        className="staff-picker__input"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && people[activeIndex] ? optionId(activeIndex) : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        autoComplete="off"
        spellCheck={false}
        autoFocus
        placeholder={(open && selected?.name) || "Search or select your name"}
        value={open ? query : (selected?.name ?? "")}
        onChange={(e) => search(e.target.value)}
        onFocus={(e) => e.target.select()}
        onClick={show}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      <ChevronDown className="staff-picker__arrow" size={16} aria-hidden="true" />
      {open && (
        <AnchoredPopover anchorRef={fieldRef} matchWidth gap={6}>
          <div className="staff-picker__panel" onMouseDown={(e) => e.preventDefault()}>
            <div
              id={listId}
              ref={listRef}
              role="listbox"
              aria-label="Staff"
              className="staff-picker__list"
            >
              {shownGroups.map((group) => (
                <div key={group.label} role="group" aria-label={group.label}>
                  <div className="staff-picker__group" aria-hidden="true">
                    {group.label}
                  </div>
                  {group.people.map((person) => {
                    const index = people.indexOf(person);
                    return (
                      <div
                        key={person.id}
                        id={optionId(index)}
                        role="option"
                        aria-selected={person.id === value}
                        className={`staff-picker__option${index === activeIndex ? " is-active" : ""}`}
                        onClick={() => choose(person)}
                        onMouseMove={() => setActive(index)}
                      >
                        <span className="staff-picker__name">
                          {person.name}
                          {person.detail && (
                            <span className="staff-picker__detail">{person.detail}</span>
                          )}
                        </span>
                        {person.id === value && <Check size={16} aria-hidden="true" />}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
            {status && (
              <div className="staff-picker__status" role="status">
                {status}
                {listFailed && !loading && (
                  <button type="button" className="staff-picker__retry" onClick={onRetry}>
                    Try again
                  </button>
                )}
              </div>
            )}
          </div>
        </AnchoredPopover>
      )}
    </div>
  );
}

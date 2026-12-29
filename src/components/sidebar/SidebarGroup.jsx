import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { isOnPath } from "../../config/navigation";
import NavCount from "./NavCount";
import SidebarLink from "./SidebarLink";

const CLOSE_DELAY_MS = 200;
const EDGE = 8;
const GAP = 12;

const canHover = () => window.matchMedia?.("(hover: hover) and (pointer: fine)").matches;

const placeBeside = (button) => {
  const rect = button.getBoundingClientRect();
  const left = rect.right + GAP;
  return rect.top > window.innerHeight / 2
    ? { left, bottom: window.innerHeight - rect.bottom, maxHeight: rect.bottom - EDGE }
    : { left, top: rect.top, maxHeight: window.innerHeight - rect.top - EDGE };
};

export default function SidebarGroup({
  label,
  icon: Icon,
  items,
  navState,
  pathname,
  expanded,
  open,
  onOpen,
  onToggle,
  opensOnHover,
}) {
  const [flyout, setFlyout] = useState(false);
  const [place, setPlace] = useState(null);
  const buttonRef = useRef(null);
  const listRef = useRef(null);
  const focusOnOpen = useRef(false);
  const hoverOpened = useRef(false);
  const closeTimer = useRef(null);
  const listId = useId();
  const active = items.some((item) => isOnPath(item, pathname));
  const counts = items.map((item) => item.count?.(navState) ?? 0);
  const total = counts.reduce((sum, value) => sum + value, 0);
  const alert = items.some((item, index) => item.countLabel && counts[index] > 0);
  const flyoutOpen = flyout && !expanded;
  const listOpen = expanded ? open : flyoutOpen;

  useEffect(() => {
    setFlyout(false);
  }, [pathname, expanded]);

  useEffect(() => {
    if (!flyout) hoverOpened.current = false;
  }, [flyout]);

  useEffect(() => () => clearTimeout(closeTimer.current), []);

  const hoverIn = () => {
    if (expanded || !opensOnHover || !canHover()) return;
    clearTimeout(closeTimer.current);
    if (!flyout) {
      hoverOpened.current = true;
      setFlyout(true);
    }
  };

  const hoverOut = () => {
    if (expanded || !opensOnHover || !canHover()) return;
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setFlyout(false), CLOSE_DELAY_MS);
  };

  useLayoutEffect(() => {
    if (flyoutOpen && buttonRef.current) setPlace(placeBeside(buttonRef.current));
  }, [flyoutOpen]);

  useEffect(() => {
    if (!flyoutOpen) return undefined;
    const close = () => setFlyout(false);
    const outside = (e) => {
      if (!listRef.current?.contains(e.target) && !buttonRef.current?.contains(e.target)) close();
    };
    const key = (e) => {
      if (e.key !== "Escape") return;
      close();
      buttonRef.current?.focus();
    };
    const scrolled = (e) => {
      if (!listRef.current?.contains(e.target)) close();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", scrolled, true);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", scrolled, true);
    };
  }, [flyoutOpen]);

  const focusItem = (step) => {
    const links = [...(listRef.current?.querySelectorAll("a") ?? [])];
    if (!links.length) return;
    const at = links.indexOf(document.activeElement);
    const next = at < 0 ? (step < 0 ? links.length - 1 : 0) : at + step;
    links[(next + links.length) % links.length].focus();
  };

  useEffect(() => {
    if (!flyoutOpen || !place || !focusOnOpen.current) return;
    focusOnOpen.current = false;
    focusItem(1);
  }, [flyoutOpen, place]);

  const onClick = () => {
    if (expanded) {
      onToggle();
      return;
    }
    onOpen();
    if (hoverOpened.current) {
      hoverOpened.current = false;
      return;
    }
    setFlyout((was) => !was);
  };

  const onListKey = (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    focusItem(e.key === "ArrowDown" ? 1 : -1);
  };

  return (
    <div className="tab-group">
      <button
        ref={buttonRef}
        type="button"
        className={`tab-btn tab-menu-btn ${active ? "tab-btn--active" : "tab-btn--inactive"}`}
        aria-haspopup={expanded ? undefined : "menu"}
        aria-expanded={listOpen}
        aria-controls={listOpen ? listId : undefined}
        onClick={onClick}
        onMouseEnter={hoverIn}
        onMouseLeave={hoverOut}
        onKeyDown={(e) => {
          if (expanded || e.key !== "ArrowDown") return;
          e.preventDefault();
          focusOnOpen.current = true;
          setFlyout(true);
        }}
      >
        <Icon size={18} className="tab-btn__icon" aria-hidden="true" />
        <span className="tab-btn__label">{label}</span>
        <NavCount value={total} alert={alert} label={alert ? `${total} waiting` : undefined} />
        <ChevronDown size={14} className="tab-menu-caret" aria-hidden="true" />
      </button>
      {expanded ? (
        <div className="tab-group__reveal" data-open={open}>
          <div className="tab-group__clip">
            <ul id={listId} className="tab-group__list" aria-label={label}>
              {items.map((item) => (
                <li key={item.path}>
                  <SidebarLink item={item} navState={navState} pathname={pathname} nested />
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
      {flyoutOpen && place ? (
        <div
          ref={listRef}
          id={listId}
          className="tab-menu"
          role="menu"
          data-motion-side=""
          aria-label={label}
          style={place}
          onMouseEnter={hoverIn}
          onMouseLeave={hoverOut}
          onKeyDown={onListKey}
        >
          <span className="tab-menu__title" aria-hidden="true">
            {label}
          </span>
          {items.map((item) => (
            <SidebarLink
              key={item.path}
              item={item}
              navState={navState}
              pathname={pathname}
              nested
              role="menuitem"
              onClick={() => setFlyout(false)}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

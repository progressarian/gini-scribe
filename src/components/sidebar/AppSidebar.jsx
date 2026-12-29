import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { LogOut, X } from "lucide-react";
import { buildNavEntries, isOnPath } from "../../config/navigation";
import useSidebarMode, { SIDEBAR_MODES } from "../../hooks/useSidebarMode";
import useBodyScrollLock from "../../hooks/useBodyScrollLock";
import AccountMenu from "../header/AccountMenu";
import SidebarGroup from "./SidebarGroup";
import SidebarLink from "./SidebarLink";
import SidebarModeMenu from "./SidebarModeMenu";
import "./AppSidebar.css";

const LEAVE_DELAY_MS = 200;

export default function AppSidebar({ navState, isMobile, drawerOpen, onCloseDrawer, onLogout }) {
  const { pathname } = useLocation();
  const [mode, setMode] = useSidebarMode();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [tip, setTip] = useState(null);
  const leaveTimer = useRef(null);
  const closeRef = useRef(null);
  const panelRef = useRef(null);

  const entries = buildNavEntries(navState);
  const activeGroup =
    entries.find((entry) => entry.items?.some((item) => isOnPath(item, pathname)))?.key ?? null;
  const [openGroup, setOpenGroup] = useState(activeGroup);

  const drawer = isMobile && drawerOpen;
  const peeking = mode === SIDEBAR_MODES.HOVER && (hovered || focused || modeMenuOpen);
  const expanded = isMobile || mode === SIDEBAR_MODES.OPEN || peeking;

  useEffect(() => {
    setOpenGroup(activeGroup);
  }, [activeGroup]);

  useEffect(() => {
    setTip(null);
  }, [pathname, expanded]);

  useEffect(() => {
    const el = panelRef.current;
    if (!el) return undefined;
    const enter = (e) => {
      if (e.pointerType !== "mouse") return;
      clearTimeout(leaveTimer.current);
      setHovered(true);
    };
    const leave = () => {
      clearTimeout(leaveTimer.current);
      leaveTimer.current = setTimeout(() => setHovered(false), LEAVE_DELAY_MS);
    };
    el.addEventListener("pointerenter", enter);
    el.addEventListener("pointerleave", leave);
    return () => {
      clearTimeout(leaveTimer.current);
      setHovered(false);
      el.removeEventListener("pointerenter", enter);
      el.removeEventListener("pointerleave", leave);
    };
  }, [isMobile, drawerOpen]);

  useBodyScrollLock(drawer);

  useEffect(() => {
    if (!drawer) return undefined;
    closeRef.current?.focus();
    const onKey = (e) => e.key === "Escape" && onCloseDrawer();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer, onCloseDrawer]);

  if (isMobile && !drawerOpen) return null;

  const showTip = (label, el) => {
    if (!label) {
      setTip(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    setTip({ label, top: rect.top + rect.height / 2 });
  };

  const className = [
    "side",
    "no-print",
    expanded ? "side--expanded" : "side--rail",
    peeking && "side--peek",
    isMobile && "side--drawer",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <aside className={className} aria-label="Sidebar" data-motion-exit={isMobile ? "" : undefined}>
      {isMobile ? (
        <button
          type="button"
          className="side__backdrop"
          aria-label="Close menu"
          tabIndex={-1}
          onClick={onCloseDrawer}
        />
      ) : null}
      <div
        className="side__panel"
        ref={panelRef}
        onKeyUp={() => setFocused(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
        }}
      >
        <div className="side__brand">
          <img
            className="side__logo"
            src="/brand/logo.png"
            alt="Gini Health"
            width="48"
            height="35"
          />
          <span className="side__title">
            Scribe
            <span className="side__subtitle">Advanced Care Hospital</span>
          </span>
          {isMobile ? (
            <button
              ref={closeRef}
              type="button"
              className="side__close"
              aria-label="Close menu"
              onClick={onCloseDrawer}
            >
              <X size={18} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <nav className="tabs" aria-label="Main navigation" onScroll={() => setTip(null)}>
          {entries.map((entry) =>
            entry.items ? (
              <SidebarGroup
                key={entry.key}
                label={entry.label}
                icon={entry.icon}
                items={entry.items}
                navState={navState}
                pathname={pathname}
                expanded={expanded}
                open={openGroup === entry.key}
                onOpen={() => setOpenGroup(entry.key)}
                onToggle={() => setOpenGroup((was) => (was === entry.key ? null : entry.key))}
                opensOnHover={mode === SIDEBAR_MODES.CLOSED}
              />
            ) : (
              <SidebarLink
                key={entry.key}
                item={entry.item}
                navState={navState}
                pathname={pathname}
                onTip={expanded ? undefined : showTip}
              />
            ),
          )}
        </nav>
        <div className="side__foot">
          <AccountMenu
            sidebar
            user={navState.doctor}
            onLogout={onLogout}
            onTip={expanded ? undefined : showTip}
          />
          {isMobile ? null : (
            <SidebarModeMenu
              mode={mode}
              onChange={setMode}
              open={modeMenuOpen}
              onOpenChange={setModeMenuOpen}
            />
          )}
          <button
            type="button"
            className="tab-btn tab-btn--logout"
            onClick={onLogout}
            onMouseEnter={(e) => !expanded && showTip("Logout", e.currentTarget)}
            onMouseLeave={() => setTip(null)}
            onFocus={(e) => !expanded && showTip("Logout", e.currentTarget)}
            onBlur={() => setTip(null)}
          >
            <LogOut size={18} className="tab-btn__icon" aria-hidden="true" />
            <span className="tab-btn__label">Logout</span>
          </button>
        </div>
        {tip && !expanded ? (
          <span className="side__tip" style={{ top: tip.top }} aria-hidden="true">
            {tip.label}
          </span>
        ) : null}
      </div>
    </aside>
  );
}

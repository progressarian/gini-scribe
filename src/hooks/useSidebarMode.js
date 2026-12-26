import { useCallback, useState } from "react";

const STORAGE_KEY = "gini_sidebar_mode";
const WIDE_SCREEN = 1440;

export const SIDEBAR_MODES = { OPEN: "open", CLOSED: "closed", HOVER: "hover" };

function savedMode() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (Object.values(SIDEBAR_MODES).includes(saved)) return saved;
  } catch {
    return SIDEBAR_MODES.HOVER;
  }
  return window.innerWidth >= WIDE_SCREEN ? SIDEBAR_MODES.OPEN : SIDEBAR_MODES.HOVER;
}

export default function useSidebarMode() {
  const [mode, setMode] = useState(savedMode);
  const change = useCallback((next) => {
    setMode(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      return;
    }
  }, []);
  return [mode, change];
}

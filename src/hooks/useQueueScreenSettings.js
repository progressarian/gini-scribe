import { useCallback, useState } from "react";

const STORE_KEY = "gini_queue_screen_settings";

export const QUEUE_SCREEN_LIMITS = {
  perScreen: { min: 5, max: 60, step: 5 },
  seconds: { min: 5, max: 120, step: 5 },
};

export const QUEUE_COLUMN_CHOICES = [0, 1, 2, 3];

export const QUEUE_SCREEN_PARTS = [
  { key: "currentToken", label: "Current token" },
  { key: "fileNo", label: "File no" },
  { key: "gender", label: "Gender" },
  { key: "assignedDoctor", label: "Assigned doctor" },
];

export const QUEUE_SCREEN_DEFAULTS = {
  perScreen: 50,
  columns: 0,
  autoPage: true,
  seconds: 10,
  show: Object.fromEntries(QUEUE_SCREEN_PARTS.map(({ key }) => [key, true])),
};

const within = (value, { min, max }, fallback) =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

const clean = (saved) => ({
  perScreen: within(
    saved?.perScreen,
    QUEUE_SCREEN_LIMITS.perScreen,
    QUEUE_SCREEN_DEFAULTS.perScreen,
  ),
  seconds: within(saved?.seconds, QUEUE_SCREEN_LIMITS.seconds, QUEUE_SCREEN_DEFAULTS.seconds),
  columns: QUEUE_COLUMN_CHOICES.includes(saved?.columns)
    ? saved.columns
    : QUEUE_SCREEN_DEFAULTS.columns,
  autoPage: saved?.autoPage !== false,
  show: Object.fromEntries(
    QUEUE_SCREEN_PARTS.map(({ key }) => [key, saved?.show?.[key] !== false]),
  ),
});

const load = () => {
  try {
    return clean(JSON.parse(localStorage.getItem(STORE_KEY)));
  } catch {
    return QUEUE_SCREEN_DEFAULTS;
  }
};

export default function useQueueScreenSettings() {
  const [settings, setSettings] = useState(load);
  const change = useCallback((patch) => {
    setSettings((current) => {
      const next = clean({ ...current, ...patch });
      localStorage.setItem(STORE_KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  return [settings, change];
}

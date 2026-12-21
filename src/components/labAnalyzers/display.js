import { minutesSince } from "../../lib/giniflowTime";

export const dateTime = (iso) =>
  iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "";

export function seenText(iso) {
  const minutes = minutesSince(iso);
  if (minutes === null) return "Never";
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
  return dateTime(iso);
}

const LINK_LABELS = {
  connected: "Connected",
  listening: "Waiting for analyzer",
  disconnected: "Disconnected",
  error: "Error",
  off: "Off",
};

export const linkLabel = (state) => LINK_LABELS[state] || "Not reported";
export const linkTone = (state) => (state === "connected" ? "on" : "off");

export function lineText(analyzer) {
  if (analyzer.transport === "serial") {
    const parity = { none: "N", even: "E", odd: "O" }[analyzer.parity] || "?";
    return `${analyzer.port} · ${analyzer.baud} ${analyzer.dataBits}${parity}${analyzer.stopBits}`;
  }
  if (analyzer.transport === "tcp-client") return `${analyzer.host}:${analyzer.port}`;
  return `Listens on :${analyzer.port}`;
}

export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const NO_MACHINE = Object.freeze({
  id: "none",
  name: "No machine",
  short: "No machine",
});

export const modelIdsOf = (chosen) =>
  chosen.length ? chosen.filter((id) => id !== NO_MACHINE.id) : null;

export const machineNames = (modelIds, machines) =>
  modelIds
    .map((id) => machines.find((machine) => machine.modelId === id)?.name)
    .filter(Boolean)
    .join(" and ");

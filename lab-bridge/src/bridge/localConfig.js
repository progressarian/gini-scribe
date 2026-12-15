import { dirname, join, resolve } from "node:path";
import { readJson } from "./files.js";
import { readLineOverrides } from "./lineOverrides.js";
import { readSettings } from "./settings.js";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const KEY_PATTERN = /^glb_[a-f0-9]{12}_[A-Za-z0-9_-]{43}$/;

export const PC_MODE = Object.freeze({ READ_ONLY: "read_only", FULL: "full" });

export const normalPort = (port) => {
  const text = String(port ?? "").trim();
  return /^com\d+$/i.test(text) ? text.toUpperCase() : text;
};

export function checkLocalConfig(raw, path) {
  if (!raw || typeof raw !== "object") throw new Error(`No settings found in ${path}`);
  let url;
  try {
    url = new URL(raw.scribeUrl);
  } catch {
    throw new Error(
      "scribeUrl must be the full Scribe address, for example https://scribe.example",
    );
  }
  if (url.protocol !== "https:" && !LOCAL_HOSTS.has(url.hostname)) {
    throw new Error("scribeUrl must start with https://");
  }
  if (!KEY_PATTERN.test(raw.bridgeKey ?? "")) {
    throw new Error("bridgeKey is not a key from Settings → Lab → Bridges");
  }
  if (!Array.isArray(raw.allowedPorts)) {
    throw new Error('allowedPorts must list the ports this bridge may open, for example ["COM7"]');
  }
  const pcMode = raw.mode ?? PC_MODE.READ_ONLY;
  if (!Object.values(PC_MODE).includes(pcMode)) {
    throw new Error('mode must be "read_only" or "full"');
  }
  const dataDir = resolve(dirname(path), raw.dataDir || "data");
  return {
    scribeUrl: url.origin,
    bridgeKey: raw.bridgeKey,
    pcMode,
    allowedPorts: new Set(raw.allowedPorts.map(normalPort).filter(Boolean)),
    lines: readLineOverrides(raw.lines),
    settings: readSettings(raw.settings),
    dataDir,
    logDir: join(dataDir, "logs"),
  };
}

export const loadLocalConfig = (path) => checkLocalConfig(readJson(path), path);

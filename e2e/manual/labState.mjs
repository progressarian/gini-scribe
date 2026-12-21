import fs from "node:fs";
import path from "node:path";
import { e2eRoot } from "../setup/testEnv.mjs";

const FILE = path.join(e2eRoot, ".artifacts", "manual-lab.json");

export const STORAGE_PORT = 3102;
export const STORAGE_DIR = path.join(e2eRoot, ".artifacts", "manual-lab-files");

export function saveState(state) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

export function readState() {
  if (!fs.existsSync(FILE)) throw new Error("Run node e2e/manual/seedLab.mjs first");
  return JSON.parse(fs.readFileSync(FILE, "utf8"));
}

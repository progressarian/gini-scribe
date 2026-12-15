import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const MAX_BYTES = 5 * 1024 * 1024;
const KEEP = 5;

export function createLog({ dir = null, echo = true, maxBytes = MAX_BYTES, keep = KEEP } = {}) {
  const file = dir && join(dir, "bridge.log");
  if (dir) mkdirSync(dir, { recursive: true });

  const rotate = () => {
    if (!existsSync(file) || statSync(file).size < maxBytes) return;
    rmSync(`${file}.${keep}`, { force: true });
    for (let n = keep - 1; n >= 1; n -= 1) {
      if (existsSync(`${file}.${n}`)) renameSync(`${file}.${n}`, `${file}.${n + 1}`);
    }
    renameSync(file, `${file}.1`);
  };

  const write = (level, message) => {
    const line = `${new Date().toISOString()} ${level} ${message}`;
    if (echo) console.log(line);
    if (!file) return;
    try {
      rotate();
      appendFileSync(file, `${line}\n`);
    } catch (error) {
      console.error(`The log could not be written: ${error.message}`);
    }
  };

  return {
    info: (message) => write("INFO", message),
    warn: (message) => write("WARN", message),
    error: (message) => write("ERROR", message),
  };
}

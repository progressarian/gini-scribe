import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeSync,
} from "node:fs";
import { dirname } from "node:path";

const LOCKED = new Set(["EPERM", "EACCES", "EBUSY"]);
const RENAME_TRIES = 20;
const RENAME_WAIT_MS = 25;

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function replaceFile(from, to, { rename = renameSync, wait = pause } = {}) {
  for (let tries = 1; ; tries += 1) {
    try {
      rename(from, to);
      return;
    } catch (error) {
      if (!LOCKED.has(error.code) || tries >= RENAME_TRIES) throw error;
      wait(RENAME_WAIT_MS);
    }
  }
}

export function writeJsonAtomic(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  const fd = openSync(temporary, "w", 0o600);
  try {
    writeSync(fd, JSON.stringify(value));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  replaceFile(temporary, path);
}

export function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, ""));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

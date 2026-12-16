import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJsonAtomic } from "./files.js";

const NAME = /^\d{15}-[A-Za-z0-9:._-]+\.json$/;

export class Outbox {
  constructor({ dir, send, log, minDelayMs = 2000, maxDelayMs = 300000, deadDays = 30 }) {
    this.pendingDir = join(dir, "pending");
    this.deadDir = join(dir, "dead");
    mkdirSync(this.pendingDir, { recursive: true });
    mkdirSync(this.deadDir, { recursive: true });
    this.send = send;
    this.log = log;
    this.minDelayMs = minDelayMs;
    this.maxDelayMs = maxDelayMs;
    this.deadDays = deadDays;
    this.delayMs = minDelayMs;
    this.timer = null;
    this.flushing = null;
    this.stopped = false;
    this.lastStamp = 0;
  }

  files(dir) {
    return readdirSync(dir)
      .filter((name) => NAME.test(name))
      .sort();
  }

  counts() {
    return { pending: this.files(this.pendingDir).length, dead: this.files(this.deadDir).length };
  }

  add(payload) {
    const tail = `-${payload.idempotencyKey}.json`;
    if (this.files(this.pendingDir).some((name) => name.endsWith(tail))) return false;
    this.lastStamp = Math.max(Date.now(), this.lastStamp + 1);
    writeJsonAtomic(
      join(this.pendingDir, `${String(this.lastStamp).padStart(15, "0")}${tail}`),
      payload,
    );
    this.schedule(0);
    return true;
  }

  start() {
    this.stopped = false;
    this.purgeDead();
    this.schedule(0);
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.flushing;
  }

  schedule(ms) {
    if (this.stopped || this.flushing) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.flushing = this.flush().finally(() => {
        this.flushing = null;
        if (this.files(this.pendingDir).length) this.schedule(this.delayMs);
      });
    }, ms);
  }

  purgeDead() {
    const oldest = Date.now() - this.deadDays * 86400000;
    for (const name of this.files(this.deadDir)) {
      const path = join(this.deadDir, name);
      if (statSync(path).mtimeMs < oldest) rmSync(path);
    }
  }

  bury(name, reason) {
    renameSync(join(this.pendingDir, name), join(this.deadDir, name));
    this.log.error(`A result was refused and kept in the dead folder: ${reason}`);
  }

  async flush() {
    let failure = null;
    for (const name of this.files(this.pendingDir)) {
      if (this.stopped) return;
      const path = join(this.pendingDir, name);
      let payload;
      try {
        payload = readJson(path);
      } catch {
        this.bury(name, "the saved file is damaged");
        continue;
      }
      try {
        await this.send(payload);
      } catch (error) {
        if (error.permanent) {
          this.bury(name, error.message);
          continue;
        }
        failure = error;
        if (error.unavailable) break;
        continue;
      }
      if (existsSync(path)) rmSync(path);
    }
    if (!failure) {
      this.delayMs = this.minDelayMs;
      return;
    }
    this.delayMs = Math.min(this.delayMs * 2, this.maxDelayMs);
    this.log.warn(`Results are waiting to be sent: ${failure.message}`);
  }
}

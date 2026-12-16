import { EventEmitter } from "node:events";
import { ENQ, EOT } from "./constants.js";
import { FrameReader, RecordAssembler, nextFrameNumber } from "./frame.js";
import { splitMessages } from "./records.js";

export const DEFAULT_TAP_TIMEOUT_MS = 120000;

export class AstmTap extends EventEmitter {
  constructor(source, { idleTimeoutMs = DEFAULT_TAP_TIMEOUT_MS } = {}) {
    super();
    this.source = source;
    this.idleTimeoutMs = idleTimeoutMs;
    this.reader = new FrameReader();
    this.assembler = new RecordAssembler();
    this.timer = null;
    this.closed = false;
    this.onData = (chunk) => this.handleBytes(chunk);
    this.onClose = () => this.close();
    this.onError = () => this.close();
    this.clear();
    source.on("data", this.onData);
    source.on("close", this.onClose);
    source.on("end", this.onClose);
    source.on("error", this.onError);
  }

  get busy() {
    return this.receiving;
  }

  clear() {
    this.receiving = false;
    this.problem = null;
    this.records = [];
    this.expectedFn = 1;
    this.lastFn = null;
    this.frames = 0;
    this.assembler.reset();
    clearTimeout(this.timer);
    this.timer = null;
  }

  arm() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.abandon("the transfer stopped halfway"), this.idleTimeoutMs);
  }

  abandon(reason) {
    const lost = this.receiving && this.frames > 0;
    this.clear();
    if (lost) this.emit("discarded", { reason });
  }

  close() {
    if (this.closed) return;
    this.abandon("the line closed during a transfer");
    this.closed = true;
    this.source.off("data", this.onData);
    this.source.off("close", this.onClose);
    this.source.off("end", this.onClose);
    this.source.off("error", this.onError);
    this.emit("close");
  }

  handleBytes(chunk) {
    let noise = 0;
    for (const event of this.reader.push(chunk)) {
      if (event.type === "frame") this.onFrame(event.frame);
      else if (event.type === "noise") noise += 1;
      else if (event.byte === ENQ) this.begin();
      else if (event.byte === EOT) this.finish();
    }
    if (noise) this.emit("noise", { bytes: noise });
  }

  begin() {
    this.abandon("a new transfer started before the last one ended");
    this.receiving = true;
    this.arm();
  }

  onFrame(frame) {
    if (!this.receiving) {
      this.receiving = true;
      this.problem = "listening started in the middle of a transfer";
    }
    this.frames += 1;
    this.arm();
    if (this.problem) return;
    if (!frame.valid) {
      this.emit("frame-rejected", { reason: frame.reason });
      return;
    }
    if (frame.fn === this.lastFn) return;
    if (frame.fn !== this.expectedFn) {
      this.problem = `frame ${frame.fn} arrived, ${this.expectedFn} expected`;
      return;
    }
    this.lastFn = frame.fn;
    this.expectedFn = nextFrameNumber(frame.fn);
    this.records.push(...this.assembler.add(frame));
  }

  finish() {
    if (!this.receiving) return;
    const { records, problem, frames } = this;
    const partial = this.assembler.partial;
    this.clear();
    if (!frames) return;
    if (problem || partial) {
      this.emit("discarded", { reason: problem ?? "the transfer ended mid-record" });
      return;
    }
    const messages = splitMessages(records);
    if (!messages.length) this.emit("discarded", { reason: "the transfer had no message" });
    for (const message of messages) {
      if (message[message.length - 1].startsWith("L")) this.emit("message", message);
      else this.emit("discarded", { reason: "the message had no terminator record" });
    }
  }
}

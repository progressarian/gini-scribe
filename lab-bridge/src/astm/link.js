import { EventEmitter } from "node:events";
import { ACK, CR, ENQ, EOT, LF, NAK, DEFAULT_TIMERS, MAX_RETRIES } from "./constants.js";
import { FrameReader, RecordAssembler, frameRecords, nextFrameNumber } from "./frame.js";
import { PlainReader, encodePlain } from "./plain.js";
import { splitMessages } from "./records.js";

export const LINK_STATE = Object.freeze({
  IDLE: "idle",
  ESTABLISHING: "establishing",
  SENDING: "sending",
  RECEIVING: "receiving",
  WAITING: "waiting",
  CLOSED: "closed",
});

export const ROLE = Object.freeze({ HOST: "host", INSTRUMENT: "instrument" });

export const FRAMING = Object.freeze({ FRAMED: "framed", PLAIN: "plain", AUTO: "auto" });

export class LinkError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export class AstmLink extends EventEmitter {
  constructor(
    stream,
    { role = ROLE.HOST, timers = {}, maxRetries = MAX_RETRIES, framing = FRAMING.FRAMED } = {},
  ) {
    super();
    this.stream = stream;
    this.role = role;
    this.timers = { ...DEFAULT_TIMERS, ...timers };
    this.maxRetries = maxRetries;
    this.state = LINK_STATE.IDLE;
    this.queue = [];
    this.outgoing = null;
    this.timer = null;
    this.reader = new FrameReader();
    this.plainReader = framing === FRAMING.FRAMED ? null : new PlainReader();
    this.plainTimer = null;
    this.framing = framing === FRAMING.AUTO ? null : framing;
    this.understood = false;
    this.assembler = new RecordAssembler();
    this.received = [];
    this.expectedFn = 1;
    this.lastFn = null;
    this.onData = (chunk) => this.handleBytes(chunk);
    this.onClose = () => this.close(new LinkError("closed", "The line was disconnected"));
    this.onError = (error) => this.close(new LinkError("stream", error.message));
    stream.on("data", this.onData);
    stream.on("close", this.onClose);
    stream.on("end", this.onClose);
    stream.on("error", this.onError);
  }

  send(records) {
    if (this.state === LINK_STATE.CLOSED) {
      return Promise.reject(new LinkError("closed", "The line is closed"));
    }
    return new Promise((resolve, reject) => {
      this.queue.push({ records, resolve, reject, establishTries: 0 });
      this.kick();
    });
  }

  get busy() {
    return (
      this.state !== LINK_STATE.IDLE || this.queue.length > 0 || Boolean(this.plainReader?.active)
    );
  }

  close(error = new LinkError("closed", "The link was closed")) {
    if (this.state === LINK_STATE.CLOSED) return;
    this.clearTimer();
    this.discardReceive("line closed");
    this.endPlain("the line closed during a message");
    const pending = [...(this.outgoing ? [this.outgoing] : []), ...this.queue];
    this.outgoing = null;
    this.queue = [];
    this.setState(LINK_STATE.CLOSED);
    for (const item of pending) item.reject(error);
    this.stream.off("data", this.onData);
    this.stream.off("close", this.onClose);
    this.stream.off("end", this.onClose);
    this.stream.off("error", this.onError);
    this.emit("close", error);
  }

  setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.emit("state", state);
  }

  write(bytes) {
    if (this.state === LINK_STATE.CLOSED || this.stream.destroyed) return;
    this.stream.write(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes));
  }

  wait(ms, then) {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      then();
    }, ms);
  }

  clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  setFraming(framing) {
    if (this.framing === framing) return;
    this.framing = framing;
    this.emit("framing", framing);
  }

  sendPlain({ records, resolve, reject }) {
    try {
      this.write(encodePlain(records));
      resolve({ frames: 0 });
    } catch (error) {
      reject(error);
    }
  }

  kick(delay = 0) {
    if (this.state !== LINK_STATE.IDLE || this.queue.length === 0) return;
    if (this.framing === FRAMING.PLAIN) {
      while (this.queue.length) this.sendPlain(this.queue.shift());
      return;
    }
    if (delay > 0) {
      this.setState(LINK_STATE.WAITING);
      this.wait(delay, () => {
        this.setState(LINK_STATE.IDLE);
        this.kick();
      });
      return;
    }
    this.outgoing = this.queue.shift();
    this.establish();
  }

  establish() {
    this.outgoing.establishTries += 1;
    this.setState(LINK_STATE.ESTABLISHING);
    this.write([ENQ]);
    this.wait(this.timers.noResponseMs, () =>
      this.giveUp("no-response", "The other side did not answer ENQ"),
    );
  }

  giveUp(code, message) {
    this.clearTimer();
    this.write([EOT]);
    const item = this.outgoing;
    this.outgoing = null;
    this.setState(LINK_STATE.IDLE);
    item?.reject(new LinkError(code, message));
    this.emit("send-failed", { code, message });
    this.kick();
  }

  get quiet() {
    return this.state === LINK_STATE.IDLE || this.state === LINK_STATE.WAITING;
  }

  handleBytes(chunk) {
    const wasQuiet = this.quiet;
    this.understood = false;
    const events = this.reader.push(chunk);
    for (const event of events) {
      if (this.state === LINK_STATE.CLOSED) return;
      if (event.type === "noise" && this.plainReader && this.quiet) {
        this.onPlainByte(event.byte);
        continue;
      }
      if (event.type === "frame") this.onFrame(event.frame);
      else if (event.type === "control") this.onControl(event.byte);
      else if (this.state === LINK_STATE.ESTABLISHING) this.onEstablishReply(NAK);
      else if (this.state === LINK_STATE.SENDING) this.onFrameReply(event.byte);
    }
    if (this.plainReader?.active) {
      this.understood = true;
      this.armPlainTimer();
    }
    const onlyControl = events.length > 0 && events.every((event) => event.type === "control");
    const onlyLineEnds = chunk.every((byte) => byte === CR || byte === LF);
    if (wasQuiet && !this.understood && !onlyControl && !onlyLineEnds) {
      this.emit("noise", { bytes: chunk.length });
    }
  }

  onPlainByte(byte) {
    const events = this.plainReader.push(byte);
    if (events.length) this.understood = true;
    this.deliverPlain(events);
  }

  deliverPlain(events) {
    for (const { type, records, reason } of events) {
      clearTimeout(this.plainTimer);
      if (type === "message") {
        this.setFraming(FRAMING.PLAIN);
        this.emit("heard");
        this.emit("message", records);
      } else this.emit("discarded", { reason, records });
    }
  }

  armPlainTimer() {
    clearTimeout(this.plainTimer);
    const { plainEndMs, receiveTimeoutMs } = this.timers;
    this.plainTimer = setTimeout(
      () => this.endPlain("timed out waiting for the rest of the message"),
      this.plainReader.atTerminator ? plainEndMs : receiveTimeoutMs,
    );
  }

  endPlain(reason) {
    clearTimeout(this.plainTimer);
    if (this.plainReader) this.deliverPlain(this.plainReader.end(reason));
  }

  onControl(byte) {
    switch (this.state) {
      case LINK_STATE.IDLE:
      case LINK_STATE.WAITING:
        if (byte === ENQ) this.startReceiving();
        break;
      case LINK_STATE.ESTABLISHING:
        this.onEstablishReply(byte);
        break;
      case LINK_STATE.SENDING:
        this.onFrameReply(byte);
        break;
      case LINK_STATE.RECEIVING:
        if (byte === EOT) this.finishReceiving();
        break;
      default:
        break;
    }
  }

  onEstablishReply(byte) {
    if (byte === ACK) {
      this.emit("heard");
      this.clearTimer();
      this.frames = frameRecords(this.outgoing.records);
      this.frameIndex = 0;
      this.frameTries = 0;
      this.setState(LINK_STATE.SENDING);
      this.sendFrame();
      return;
    }
    if (byte === ENQ) {
      if (this.role === ROLE.HOST) {
        this.clearTimer();
        this.queue.unshift(this.outgoing);
        this.outgoing.establishTries -= 1;
        this.outgoing = null;
        this.emit("contention", { yielded: true });
        this.startReceiving();
      } else {
        this.emit("contention", { yielded: false });
        this.wait(this.timers.contentionRetryMs, () => this.establish());
      }
      return;
    }
    if (byte === NAK) {
      if (this.outgoing.establishTries > this.maxRetries) {
        this.giveUp("busy", `The other side stayed busy after ${this.maxRetries} retries`);
        return;
      }
      this.wait(this.timers.busyRetryMs, () => this.establish());
    }
  }

  sendFrame() {
    this.write(this.frames[this.frameIndex]);
    this.wait(this.timers.noResponseMs, () => this.giveUp("no-response", "No reply to a frame"));
  }

  onFrameReply(byte) {
    if (byte === ACK || byte === EOT) {
      this.frameIndex += 1;
      this.frameTries = 0;
      if (this.frameIndex < this.frames.length) {
        this.sendFrame();
        return;
      }
      this.clearTimer();
      this.write([EOT]);
      const item = this.outgoing;
      this.outgoing = null;
      this.setState(LINK_STATE.IDLE);
      item.resolve({ frames: this.frames.length });
      this.kick();
      return;
    }
    this.frameTries += 1;
    if (this.frameTries > this.maxRetries) {
      this.giveUp("rejected", `The other side rejected a frame after ${this.maxRetries} retries`);
      return;
    }
    this.emit("frame-retry", { index: this.frameIndex, tries: this.frameTries });
    this.sendFrame();
  }

  startReceiving() {
    this.clearTimer();
    this.understood = true;
    this.endPlain("a framed transfer started in the middle of a plain message");
    this.setFraming(FRAMING.FRAMED);
    this.reader.reset();
    this.assembler.reset();
    this.received = [];
    this.expectedFn = 1;
    this.lastFn = null;
    this.setState(LINK_STATE.RECEIVING);
    this.write([ACK]);
    this.armReceiveTimer();
  }

  armReceiveTimer() {
    this.wait(this.timers.receiveTimeoutMs, () => {
      this.discardReceive("timed out waiting for the next frame");
      this.setState(LINK_STATE.IDLE);
      this.kick(this.timers.contentionRetryMs);
    });
  }

  onFrame(frame) {
    if (this.state !== LINK_STATE.RECEIVING) return;
    this.armReceiveTimer();
    if (frame.valid) this.emit("heard");
    if (!frame.valid) {
      this.emit("frame-rejected", { reason: frame.reason });
      this.write([NAK]);
      return;
    }
    if (frame.fn === this.lastFn) {
      this.write([ACK]);
      return;
    }
    if (frame.fn !== this.expectedFn) {
      this.emit("frame-rejected", {
        reason: `frame ${frame.fn} arrived, ${this.expectedFn} expected`,
      });
      this.write([NAK]);
      return;
    }
    this.lastFn = frame.fn;
    this.expectedFn = nextFrameNumber(frame.fn);
    this.received.push(...this.assembler.add(frame));
    this.write([ACK]);
  }

  finishReceiving() {
    this.clearTimer();
    if (this.assembler.partial) {
      this.emit("discarded", { reason: "transfer ended mid-record", records: this.received });
    }
    this.assembler.reset();
    const records = this.received;
    this.received = [];
    this.setState(LINK_STATE.IDLE);
    for (const message of splitMessages(records)) {
      if (message[message.length - 1].startsWith("L")) this.emit("message", message);
      else this.emit("discarded", { reason: "message had no terminator record", records: message });
    }
    this.kick(this.queue.length ? this.timers.contentionRetryMs : 0);
  }

  discardReceive(reason) {
    if (this.state !== LINK_STATE.RECEIVING) return;
    if (this.received.length || this.assembler.partial) {
      this.emit("discarded", { reason, records: this.received });
    }
    this.received = [];
    this.assembler.reset();
  }
}

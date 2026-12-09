import {
  CR,
  ENQ,
  EOT,
  ACK,
  NAK,
  ETB,
  ETX,
  LF,
  STX,
  MAX_FRAME_TEXT,
  FORBIDDEN_IN_TEXT,
} from "./constants.js";

const CONTROL_BYTES = new Set([ENQ, EOT, ACK, NAK]);

export const nextFrameNumber = (fn) => (fn + 1) % 8;

export function checksum(bytes) {
  let sum = 0;
  for (const byte of bytes) sum = (sum + byte) & 0xff;
  return sum.toString(16).toUpperCase().padStart(2, "0");
}

function assertSendable(text) {
  for (const byte of Buffer.from(text, "latin1")) {
    if (FORBIDDEN_IN_TEXT.includes(byte)) {
      throw new Error(`Frame text may not contain control byte 0x${byte.toString(16)}`);
    }
  }
}

export function encodeFrame(fn, text, final = true) {
  if (!Number.isInteger(fn) || fn < 0 || fn > 7) throw new Error(`Bad frame number ${fn}`);
  const body = Buffer.from(`${fn}${text}`, "latin1");
  if (body.length - 1 > MAX_FRAME_TEXT) throw new Error("Frame text is longer than 240 bytes");
  const summed = Buffer.concat([body, Buffer.from([final ? ETX : ETB])]);
  return Buffer.concat([
    Buffer.from([STX]),
    summed,
    Buffer.from(checksum(summed), "latin1"),
    Buffer.from([CR, LF]),
  ]);
}

export function frameRecords(records, { startFn = 1 } = {}) {
  const frames = [];
  let fn = startFn;
  for (const record of records) {
    assertSendable(record);
    const text = `${record}\r`;
    for (let at = 0; at < text.length; at += MAX_FRAME_TEXT) {
      const chunk = text.slice(at, at + MAX_FRAME_TEXT);
      frames.push(encodeFrame(fn, chunk, at + MAX_FRAME_TEXT >= text.length));
      fn = nextFrameNumber(fn);
    }
  }
  return frames;
}

export function decodeFrame(buffer) {
  const bytes = Buffer.from(buffer);
  const fail = (reason) => ({ valid: false, reason });
  if (bytes.length < 7 || bytes[0] !== STX) return fail("frame does not start with STX");
  if (bytes[bytes.length - 2] !== CR || bytes[bytes.length - 1] !== LF) {
    return fail("frame does not end with CR LF");
  }
  const end = bytes.length - 5;
  const terminator = bytes[end];
  if (terminator !== ETX && terminator !== ETB) return fail("frame has no ETX or ETB");
  const fnChar = String.fromCharCode(bytes[1]);
  if (!/^[0-7]$/.test(fnChar)) return fail("frame number is not 0-7");
  const sent = bytes.subarray(end + 1, end + 3).toString("latin1");
  const expected = checksum(bytes.subarray(1, end + 1));
  if (sent.toUpperCase() !== expected) return fail(`checksum ${sent} should be ${expected}`);
  return {
    valid: true,
    fn: Number(fnChar),
    text: bytes.subarray(2, end).toString("latin1"),
    final: terminator === ETX,
  };
}

export class FrameReader {
  constructor() {
    this.pending = null;
  }

  reset() {
    this.pending = null;
  }

  push(chunk) {
    const events = [];
    for (const byte of Buffer.from(chunk)) {
      if (this.pending) {
        this.pending.push(byte);
        if (byte === LF) {
          events.push({ type: "frame", frame: decodeFrame(Buffer.from(this.pending)) });
          this.pending = null;
        } else if (byte === EOT || byte === ENQ) {
          this.pending = null;
          events.push({ type: "control", byte });
        }
        continue;
      }
      if (byte === STX) this.pending = [byte];
      else if (CONTROL_BYTES.has(byte)) events.push({ type: "control", byte });
      else events.push({ type: "noise", byte });
    }
    return events;
  }
}

export class RecordAssembler {
  constructor() {
    this.text = "";
  }

  reset() {
    this.text = "";
  }

  add(frame) {
    this.text += frame.text;
    if (!frame.final) return [];
    const records = this.text.split("\r").filter((record) => record.length > 0);
    this.text = "";
    return records;
  }

  get partial() {
    return this.text.length > 0;
  }
}

import { CR, LF } from "./constants.js";
import { assertSendable } from "./frame.js";

const RECORD_START = /^(H.|[PORCQML]\|)/;
const RECORD_BEGINNING = /^([HPORCQML]$|H.|[PORCQML]\|)/;
const TERMINATOR = /^L(\||$)/;
const MAX_MESSAGE_CHARS = 8 * 1024 * 1024;

export function encodePlain(records) {
  for (const record of records) assertSendable(record);
  return Buffer.from(records.map((record) => `${record}\r`).join(""), "latin1");
}

export class PlainReader {
  constructor({ maxChars = MAX_MESSAGE_CHARS } = {}) {
    this.maxChars = maxChars;
    this.reset();
  }

  reset() {
    this.text = "";
    this.records = [];
    this.size = 0;
  }

  get active() {
    return this.records.length > 0 || RECORD_BEGINNING.test(this.text);
  }

  get atTerminator() {
    return TERMINATOR.test(this.text) && this.records.length > 0;
  }

  push(byte) {
    if (byte !== CR && byte !== LF) {
      this.text += String.fromCharCode(byte);
      this.size += 1;
      return this.size > this.maxChars ? this.drop("the message was too long") : [];
    }
    const record = this.text;
    this.text = "";
    if (!record) return [];
    if (!this.records.length && !RECORD_START.test(record)) {
      this.size = 0;
      return [];
    }
    const events =
      record.startsWith("H") && this.records.length
        ? this.drop("the message had no terminator record")
        : [];
    this.records.push(record);
    if (TERMINATOR.test(record)) events.push(this.finish());
    return events;
  }

  finish() {
    const { records } = this;
    this.reset();
    return records[0].startsWith("H")
      ? { type: "message", records }
      : { type: "discarded", reason: "the message had no header record", records };
  }

  drop(reason) {
    const { records } = this;
    this.reset();
    return records.length ? [{ type: "discarded", reason, records }] : [];
  }

  end(reason) {
    if (!this.atTerminator) return this.drop(reason);
    this.records.push(this.text);
    return [this.finish()];
  }
}

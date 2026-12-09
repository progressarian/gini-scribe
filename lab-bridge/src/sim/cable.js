import { Duplex } from "node:stream";

class CableEnd extends Duplex {
  constructor(cable, side) {
    super();
    this.cable = cable;
    this.side = side;
  }

  _read() {}

  _write(chunk, _encoding, done) {
    this.cable.carry(this.side, Buffer.from(chunk));
    done();
  }
}

const label = (byte) =>
  ({
    0x02: "<STX>",
    0x03: "<ETX>",
    0x04: "<EOT>",
    0x05: "<ENQ>",
    0x06: "<ACK>",
    0x0a: "<LF>",
    0x0d: "<CR>",
    0x15: "<NAK>",
    0x17: "<ETB>",
  })[byte] ?? String.fromCharCode(byte);

export class Cable {
  constructor({ latencyMs = 0 } = {}) {
    this.latencyMs = latencyMs;
    this.a = new CableEnd(this, "a");
    this.b = new CableEnd(this, "b");
    this.filters = { a: [], b: [] };
    this.log = [];
    this.cut = false;
  }

  carry(from, bytes) {
    if (this.cut) return;
    let out = bytes;
    for (const filter of this.filters[from]) out = filter(out) ?? out;
    if (!out.length) return;
    this.log.push({ from, bytes: out });
    const to = from === "a" ? this.b : this.a;
    const deliver = () => !this.cut && !to.destroyed && to.push(out);
    if (this.latencyMs > 0) setTimeout(deliver, this.latencyMs);
    else setImmediate(deliver);
  }

  tamper(from, filter) {
    this.filters[from].push(filter);
    return () => {
      this.filters[from] = this.filters[from].filter((f) => f !== filter);
    };
  }

  unplug() {
    this.cut = true;
    this.a.destroy();
    this.b.destroy();
  }

  transcript(from) {
    return this.log
      .filter((entry) => !from || entry.from === from)
      .map((entry) => [...entry.bytes].map(label).join(""))
      .join("");
  }
}

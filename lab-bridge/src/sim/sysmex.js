import { EventEmitter } from "node:events";
import { AstmLink, FRAMING, ROLE } from "../astm/link.js";
import { buildRecord, headerFields, parseMessage } from "../astm/records.js";

const SAMPLE_ID_WIDTH = 22;
const STATUS_BY_REPORT = { Q: "ordered", Y: "no-order", X: "skip" };
const stamp = (date = new Date()) => date.toISOString().replace(/[-:T]/g, "").slice(0, 14);

const header = (name) =>
  buildRecord([
    ...headerFields(),
    "",
    "",
    `${name}^00-01^11001^^^^12345678`,
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "E1394-97",
  ]);

export class SimulatedSysmex extends EventEmitter {
  constructor(
    stream,
    { timers, replyTimeoutMs = 10000, instrumentName = "XN-330", framing = FRAMING.FRAMED } = {},
  ) {
    super();
    this.instrumentName = instrumentName;
    this.replyTimeoutMs = replyTimeoutMs;
    this.link = new AstmLink(stream, { role: ROLE.INSTRUMENT, timers, framing });
    this.waiting = new Map();
    this.lateReplies = [];
    this.link.on("message", (records) => this.receive(records));
  }

  specimen(sample) {
    return [
      sample.adaptor ?? "",
      sample.position ?? "",
      sample.sampleId.padStart(SAMPLE_ID_WIDTH, " "),
      sample.attribute ?? "B",
    ].join("^");
  }

  async query(sample, { status = "" } = {}) {
    const key = sample.sampleId.trim();
    const answer = new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(key);
        resolve({ status: "timeout", tests: [] });
      }, this.replyTimeoutMs);
      this.waiting.set(key, (reply) => {
        clearTimeout(timer);
        this.waiting.delete(key);
        resolve(reply);
      });
    });
    const q = ["Q", "1", this.specimen(sample), "", "", "", stamp(), "", "", "", "", "", status];
    await this.link.send([header(this.instrumentName), buildRecord(q), "L|1|N"]);
    return answer;
  }

  receive(records) {
    const message = parseMessage(records);
    for (const { orders } of message.patients) {
      for (const { record } of orders) {
        const sampleId = (record.components(3)[2] ?? "").trim();
        const tests = record
          .repeats(5)
          .map((test) => test.split("^")[4] ?? "")
          .filter(Boolean)
          .map((code) => ({ code }));
        const reply = { status: STATUS_BY_REPORT[record.value(26)] ?? "no-order", tests, records };
        const resolve = this.waiting.get(sampleId);
        if (resolve) resolve(reply);
        else this.lateReplies.push({ sampleId, ...reply });
      }
    }
  }

  resultRecords(
    sample,
    results,
    { qc = false, rerun = false, warnings = [], images = true, at = new Date() } = {},
  ) {
    const when = stamp(at);
    const ordered = results.map((r) => `^^^^${r.code}`).join("\\");
    const records = [
      header(this.instrumentName),
      qc ? "P|1" : "P|1|||||||U",
      buildRecord([
        "O",
        "1",
        "",
        this.specimen(sample),
        ordered,
        "",
        "",
        "",
        "",
        "",
        "",
        qc ? "Q" : rerun ? "A" : "N",
        ...Array(13).fill(""),
        "F",
      ]),
    ];
    let n = 0;
    const push = (fields) => records.push(buildRecord(["R", String((n += 1)), ...fields]));
    for (const r of results) {
      push([
        `^^^^${r.code}^1`,
        r.value,
        r.unit ?? "",
        "",
        r.flag ?? "N",
        "",
        "",
        "",
        "",
        "",
        "",
        when,
      ]);
    }
    for (const warning of warnings) {
      push([
        `^^^^${warning}`,
        warning.endsWith("?") ? "100" : "",
        "",
        "",
        "A",
        "",
        "",
        "",
        "",
        "",
        "",
        when,
      ]);
    }
    if (images) {
      push([
        "^^^^SCAT_WDF",
        "PNG&R&20261209&R&2026_12_09_10_00_WDF.PNG",
        "",
        "",
        "N",
        "",
        "",
        "",
        "",
        "",
        "",
        when,
      ]);
      push(["^^^^DIST_RBC", "RBC^50^200^1^2^3^4^5", "", "", "N", "", "", "", "", "", "", when]);
    }
    records.push("L|1|N");
    return records;
  }

  sendResults(sample, results, options) {
    return this.link.send(this.resultRecords(sample, results, options));
  }

  close() {
    this.link.close();
  }
}

import { EventEmitter } from "node:events";
import { AstmLink, ROLE } from "../astm/link.js";
import { buildRecord, headerFields, parseMessage } from "../astm/records.js";

export const SIM_MODELS = Object.freeze({
  c311: {
    instrumentName: "cobas c 311",
    module: "P1",
    resultTest: (t) => `^^^${t.code}/${t.dilution ?? ""}`,
    value: (v) => v,
  },
  e411: {
    instrumentName: "cobas-e411",
    module: "E1",
    resultTest: (t) => `^^^${t.code}/${t.dilution ?? ""}/${t.preDilution ?? "not"}`,
    value: (v) => `${v}^`,
  },
});

const stamp = (date = new Date()) => date.toISOString().replace(/[-:T]/g, "").slice(0, 14);

const header = (name, meaning) =>
  buildRecord([...headerFields(), "", "", `${name}^1`, "", "", "", "", "host", meaning, "P", "1"]);

function order(fields) {
  const record = [];
  for (const [index, value] of Object.entries(fields)) record[Number(index) - 1] = value;
  return buildRecord(Array.from(record, (field) => field ?? ""));
}

export class SimulatedAnalyzer extends EventEmitter {
  constructor(stream, { model = "e411", timers, replyTimeoutMs = 10000, operator = "admin" } = {}) {
    super();
    this.profile = SIM_MODELS[model];
    if (!this.profile) throw new Error(`Unknown simulator model ${model}`);
    this.replyTimeoutMs = replyTimeoutMs;
    this.operator = operator;
    this.link = new AstmLink(stream, { role: ROLE.INSTRUMENT, timers });
    this.waiting = new Map();
    this.lateReplies = [];
    this.batchOrders = [];
    this.link.on("message", (records) => this.receive(records));
  }

  location(sample) {
    return [
      sample.sequenceNo ?? "1",
      sample.rackId ?? "50001",
      sample.position ?? "001",
      "",
      sample.sampleType ?? "S1",
      sample.containerType ?? "SC",
    ].join("^");
  }

  rawId(sample) {
    return sample.padTo ? sample.sampleId.padStart(sample.padTo, " ") : sample.sampleId;
  }

  queryRecords(sample, status) {
    return [
      header(this.profile.instrumentName, "TSREQ^REAL"),
      buildRecord([
        "Q",
        "1",
        `^^${this.rawId(sample)}^${this.location(sample)}`,
        "",
        "ALL",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        status,
      ]),
      "L|1|N",
    ];
  }

  async query(sample) {
    const key = sample.sampleId.trim();
    const answer = new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(key);
        resolve(null);
      }, this.replyTimeoutMs);
      this.waiting.set(key, (reply) => {
        clearTimeout(timer);
        this.waiting.delete(key);
        resolve(reply);
      });
    });
    await this.link.send(this.queryRecords(sample, "O"));
    const reply = await answer;
    if (reply) return reply;
    await this.link.send(this.queryRecords(sample, "A"));
    return { status: "cancelled", tests: [] };
  }

  receive(records) {
    const message = parseMessage(records);
    const [meaning, mode] = message.header?.components(11) ?? [];
    if (meaning !== "TSDWN") return;
    for (const { orders } of message.patients) {
      for (const { record } of orders) {
        const sampleId = record.value(3).trim();
        const tests = record.repeats(5).map((test) => {
          const [, , , code = "", dilution = ""] = test.split("^");
          return { code, dilution };
        });
        const reply = { status: tests.length ? "ordered" : "no-order", tests, records };
        if (mode === "BATCH") {
          this.batchOrders.push({ sampleId, ...reply });
          continue;
        }
        const resolve = this.waiting.get(sampleId);
        if (resolve) resolve(reply);
        else {
          this.lateReplies.push({ sampleId, ...reply });
          this.emit("late-reply", { sampleId, ...reply });
        }
      }
    }
  }

  resultRecords(sample, results, { qc = false, rerun = false, at = new Date() } = {}) {
    const tests = results.map((r) => `^^^${r.code}^${r.dilution ?? ""}`).join("\\");
    const records = [
      header(this.profile.instrumentName, "RSUPL^REAL"),
      "P|1",
      order({
        1: "O",
        2: "1",
        3: this.rawId(sample),
        4: this.location({ ...sample, sampleType: qc ? "QC" : sample.sampleType }),
        5: tests,
        6: qc ? "" : (sample.priority ?? "R"),
        12: qc ? "Q" : "N",
        16: "1",
        23: stamp(at),
        26: "F",
      }),
    ];
    results.forEach((result, index) => {
      records.push(
        buildRecord([
          "R",
          String(index + 1),
          this.profile.resultTest(result),
          this.profile.value(result.value),
          result.unit ?? "",
          "",
          result.flag ?? "N",
          "",
          rerun ? "C" : "F",
          "",
          this.operator,
          "",
          "",
          this.profile.module,
        ]),
      );
      if (result.alarm) records.push(`C|1|I|${result.alarm}|I`);
    });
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

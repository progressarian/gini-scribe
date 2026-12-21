import { readJson, writeJsonAtomic } from "./files.js";

export const ACTIVITY = Object.freeze({
  SENDING: "sending",
  SENT: "sent",
  NOT_SENT: "not_sent",
  NO_TESTS: "no_tests",
  RESULTS: "results",
});

export const ASKED_BY = Object.freeze({ LABEL: "label", MACHINE: "machine", NONE: "none" });

const DAY_MS = 86400000;
const SENT_TO_MACHINE = [ACTIVITY.SENT, ACTIVITY.RESULTS];

export class Activity {
  constructor({ path, log, keep = 200, keepDays = 7, now = () => Date.now() }) {
    this.path = path;
    this.log = log;
    this.keep = keep;
    this.keepDays = keepDays;
    this.now = now;
    this.entries = [];
    this.count = 0;
    this.load();
  }

  load() {
    try {
      this.entries = (readJson(this.path)?.entries ?? []).map((entry) =>
        entry.status === ACTIVITY.SENDING
          ? { ...entry, status: ACTIVITY.NOT_SENT, problem: "stopped" }
          : entry,
      );
    } catch (error) {
      this.log.warn(`The list of sent tests could not be read and starts empty: ${error.message}`);
    }
  }

  save() {
    const oldest = this.now() - this.keepDays * DAY_MS;
    this.entries = this.entries
      .filter((entry) => new Date(entry.at).getTime() >= oldest)
      .slice(0, this.keep);
    try {
      writeJsonAtomic(this.path, { entries: this.entries });
    } catch (error) {
      this.log.warn(`The list of sent tests could not be saved: ${error.message}`);
    }
  }

  put(key, changes) {
    const at = new Date(this.now()).toISOString();
    const found = this.entries.find((entry) => entry.key === key);
    if (found) Object.assign(found, changes, { updatedAt: at });
    else {
      this.entries.unshift({
        key,
        at,
        updatedAt: at,
        tries: 1,
        problem: null,
        done: [],
        ...changes,
      });
    }
    this.save();
  }

  sending(analyzer, order) {
    const key = `label-${order.id}`;
    const before = this.entries.find((entry) => entry.key === key);
    this.put(key, {
      analyzerId: analyzer.id,
      machine: analyzer.name,
      tube: order.accession,
      askedBy: ASKED_BY.LABEL,
      codes: order.tests.map((test) => test.code),
      names: order.names ?? [],
      status: ACTIVITY.SENDING,
      tries: (before?.tries ?? 0) + 1,
      problem: null,
    });
    return {
      sent: () => this.put(key, { status: ACTIVITY.SENT }),
      failed: (problem) => this.put(key, { status: ACTIVITY.NOT_SENT, problem }),
    };
  }

  answered(analyzer, { query, tests, names = [], problem = null }) {
    this.count += 1;
    this.put(`machine-${this.now()}-${this.count}`, {
      analyzerId: analyzer.id,
      machine: analyzer.name,
      tube: query.sampleId,
      askedBy: ASKED_BY.MACHINE,
      codes: tests.map((test) => test.code),
      names,
      status: problem ? ACTIVITY.NOT_SENT : tests.length ? ACTIVITY.SENT : ACTIVITY.NO_TESTS,
      problem,
    });
  }

  received(analyzer, sampleId, codes) {
    const tube = sampleId ?? "";
    const order = this.entries.find(
      (entry) =>
        entry.analyzerId === analyzer.id &&
        entry.tube === tube &&
        SENT_TO_MACHINE.includes(entry.status) &&
        codes.some((code) => entry.codes.includes(code)),
    );
    if (order) {
      const done = [...new Set([...order.done, ...codes])].filter((code) =>
        order.codes.includes(code),
      );
      this.put(order.key, { status: ACTIVITY.RESULTS, done });
      return;
    }
    this.count += 1;
    this.put(`results-${this.now()}-${this.count}`, {
      analyzerId: analyzer.id,
      machine: analyzer.name,
      tube,
      askedBy: ASKED_BY.NONE,
      codes,
      names: [],
      status: ACTIVITY.RESULTS,
      done: codes,
    });
  }
}

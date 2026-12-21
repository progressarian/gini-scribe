import { EventEmitter } from "node:events";
import { MESSAGE_KIND } from "../drivers/cobas.js";

const NO_ORDER = Object.freeze({ tests: [] });

const queryKey = (query) =>
  `${query.sampleId}|${query.sequenceNo}|${query.rackId}|${query.position}`;

function withinBudget(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve) => {
      timer = setTimeout(() => resolve({ timedOut: true }), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export class HostSession extends EventEmitter {
  constructor({
    link,
    driver,
    lookupOrder,
    onResults = async () => {},
    isQualitative = () => false,
    replyBudgetMs = 8000,
  }) {
    super();
    this.link = link;
    this.driver = driver;
    this.lookupOrder = lookupOrder;
    this.onResults = onResults;
    this.isQualitative = isQualitative;
    this.replyBudgetMs = replyBudgetMs;
    this.pending = new Map();
    link.on("message", (records) => {
      this.handle(records).catch((error) => this.emit("error", error, records));
    });
  }

  async handle(records) {
    const { kind } = this.driver.describe(records);
    if (kind === MESSAGE_KIND.QUERY) {
      await Promise.all(this.driver.parseQuery(records).map((query) => this.answer(query)));
      return;
    }
    if (kind === MESSAGE_KIND.RESULTS) {
      const samples = this.driver.parseResults(records, { isQualitative: this.isQualitative });
      this.emit("results", samples);
      await this.onResults(samples, records);
      return;
    }
    this.emit("ignored", { kind, records });
  }

  async answer(query) {
    const key = queryKey(query);
    if (query.cancel) {
      const pending = this.pending.get(key);
      if (pending) pending.cancelled = true;
      this.emit("cancelled", query);
      return;
    }
    const pending = { cancelled: false };
    this.pending.set(key, pending);
    const started = Date.now();
    let order;
    try {
      order = query.generatedId
        ? null
        : await withinBudget(this.lookupOrder(query), this.replyBudgetMs);
    } catch (error) {
      this.emit("lookup-failed", { query, error });
      order = null;
    }
    this.pending.delete(key);
    const timedOut = Boolean(order?.timedOut);
    const reply = !order || timedOut ? NO_ORDER : order;
    const elapsedMs = Date.now() - started;
    if (pending.cancelled) {
      this.emit("reply-dropped", { query, elapsedMs });
      return;
    }
    try {
      await this.link.send(this.driver.buildOrderReply(query, reply));
    } catch (error) {
      this.emit("answer-failed", { query, tests: reply.tests, names: reply.names, error });
      throw error;
    }
    this.emit("answered", {
      query,
      tests: reply.tests,
      names: reply.names,
      timedOut,
      elapsedMs,
    });
  }
}

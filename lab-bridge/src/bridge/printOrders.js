export const PROBLEM = Object.freeze({
  NO_ANSWER: "no_answer",
  BUSY: "busy",
  REFUSED: "refused",
  PORT_CLOSED: "port_closed",
  OTHER: "other",
});

export const problemOf = (error) => PROBLEM_BY_CODE[error.code] ?? PROBLEM.OTHER;

const PROBLEM_BY_CODE = {
  "no-response": PROBLEM.NO_ANSWER,
  busy: PROBLEM.BUSY,
  rejected: PROBLEM.REFUSED,
  closed: PROBLEM.PORT_CLOSED,
  stream: PROBLEM.PORT_CLOSED,
};

export class PrintOrders {
  constructor({
    client,
    log,
    activity,
    lineFor,
    active,
    waitSeconds = 20,
    idleMs = 2000,
    minRetryMs = 2000,
    maxRetryMs = 60000,
  }) {
    this.client = client;
    this.log = log;
    this.activity = activity;
    this.lineFor = lineFor;
    this.active = active;
    this.waitSeconds = waitSeconds;
    this.idleMs = idleMs;
    this.minRetryMs = minRetryMs;
    this.maxRetryMs = maxRetryMs;
    this.retryMs = minRetryMs;
    this.unreported = new Map();
    this.failing = false;
    this.stopping = new AbortController();
    this.running = null;
  }

  get stopped() {
    return this.stopping.signal.aborted;
  }

  start() {
    this.running = this.run();
  }

  async stop() {
    this.stopping.abort();
    await this.running;
    await this.report().catch((error) =>
      this.log.warn(`Scribe was not told about the last orders: ${error.message}`),
    );
  }

  pause(ms) {
    const { signal } = this.stopping;
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener("abort", done, { once: true });
      if (signal.aborted) done();
    });
  }

  async run() {
    while (!this.stopped) {
      if (!this.active()) {
        await this.pause(this.idleMs);
        continue;
      }
      try {
        await this.report();
        const asked = Date.now();
        const { orders = [] } = await this.client.printOrders(
          this.waitSeconds,
          this.stopping.signal,
        );
        this.failing = false;
        this.retryMs = this.minRetryMs;
        await this.deliver(orders);
        if (!orders.length && Date.now() - asked < this.idleMs) await this.pause(this.idleMs);
      } catch (error) {
        if (this.stopped) return;
        if (!this.failing) {
          this.log.warn(`Printed orders cannot be fetched from Scribe: ${error.message}`);
        }
        this.failing = true;
        await this.pause(this.retryMs);
        this.retryMs = Math.min(this.retryMs * 2, this.maxRetryMs);
      }
    }
  }

  async report() {
    for (const [id, outcome] of this.unreported) {
      try {
        await this.client.orderSent(id, outcome);
      } catch (error) {
        if (!error.permanent) throw error;
        this.log.error(`Scribe refused the note about an order: ${error.message}`);
      }
      this.unreported.delete(id);
    }
  }

  async deliver(orders) {
    const byAnalyzer = new Map();
    for (const order of orders) {
      byAnalyzer.set(order.analyzerId, [...(byAnalyzer.get(order.analyzerId) ?? []), order]);
    }
    await Promise.all([...byAnalyzer].map(([id, list]) => this.deliverTo(this.lineFor(id), list)));
  }

  async deliverTo(line, orders) {
    const name = line?.analyzer.name ?? "An analyzer that is not open";
    for (const order of orders) {
      if (this.stopped) return;
      const codes = order.tests.map((test) => test.code);
      const entry = this.activity.sending(line?.analyzer ?? { id: order.analyzerId, name }, order);
      try {
        if (!line) throw Object.assign(new Error("its port is not open"), { code: "closed" });
        await line.sendOrder(order);
        this.unreported.set(order.id, { sent: true, codes });
        entry.sent();
        this.log.info(`${name}: a printed order with ${codes.length} test code(s) was sent`);
      } catch (error) {
        const problem = problemOf(error);
        entry.failed(problem);
        this.unreported.set(order.id, { sent: false, codes, problem });
        this.log.warn(`${name}: a printed order was not sent: ${error.message}`);
        return;
      }
    }
  }
}

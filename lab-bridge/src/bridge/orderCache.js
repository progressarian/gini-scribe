import { readJson, writeJsonAtomic } from "./files.js";

const DAY_MS = 86400000;

export class OrderCache {
  constructor({ path, client, log, keepDays = 3, now = () => Date.now() }) {
    this.path = path;
    this.client = client;
    this.log = log;
    this.keepDays = keepDays;
    this.now = now;
    this.since = null;
    this.orders = new Map();
    this.refreshedAt = null;
    this.load();
  }

  load() {
    try {
      const saved = readJson(this.path);
      if (!saved) return;
      this.since = saved.since ?? null;
      this.refreshedAt = saved.refreshedAt ?? null;
      this.orders = new Map(Object.entries(saved.orders ?? {}));
    } catch (error) {
      this.log.warn(`The saved order copy could not be read and starts empty: ${error.message}`);
    }
  }

  save() {
    writeJsonAtomic(this.path, {
      since: this.since,
      refreshedAt: this.refreshedAt,
      orders: Object.fromEntries(this.orders),
    });
  }

  prune() {
    const oldest = this.now() - this.keepDays * DAY_MS;
    for (const [accession, order] of this.orders) {
      if (new Date(order.updatedAt).getTime() < oldest) this.orders.delete(accession);
    }
  }

  async refresh() {
    try {
      const { orders, until } = await this.client.ordersSince(this.since);
      for (const order of orders ?? []) {
        this.orders.set(order.accession, {
          cancelled: Boolean(order.cancelled),
          updatedAt: order.updatedAt,
          byModel: order.byModel ?? {},
        });
      }
      this.since = until ?? this.since;
      this.refreshedAt = new Date(this.now()).toISOString();
      this.prune();
      this.save();
      return true;
    } catch (error) {
      this.log.warn(`The order copy could not be refreshed: ${error.message}`);
      return false;
    }
  }

  lookup(accession, modelCode) {
    const order = this.orders.get(accession);
    if (!order) return null;
    if (order.cancelled) return { tests: [], reply: "skip" };
    const tests = order.byModel?.[modelCode] ?? [];
    return { tests, reply: tests.length ? "order" : "no_order" };
  }

  get size() {
    return this.orders.size;
  }
}

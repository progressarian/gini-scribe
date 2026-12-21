import { join } from "node:path";
import { listDrivers } from "../drivers/index.js";
import { Activity } from "./activity.js";
import { AnalyzerLine, CONTACT, MODE } from "./analyzerLine.js";
import { withLine } from "./lineOverrides.js";
import { readJson, writeJsonAtomic } from "./files.js";
import { PC_MODE, normalPort } from "./localConfig.js";
import { OrderCache } from "./orderCache.js";
import { Outbox } from "./outbox.js";
import { PrintOrders, problemOf } from "./printOrders.js";
import { holdsResults, payloadsFor, unreadablePayload } from "./payload.js";

const MODES = new Set(Object.values(MODE));

export const permitted = (analyzer, pcMode) =>
  pcMode === PC_MODE.FULL || analyzer.mode === MODE.OFF || !MODES.has(analyzer.mode)
    ? analyzer
    : { ...analyzer, mode: MODE.LISTEN };

export function refusal(analyzer, allowedPorts) {
  const { line, mode, model } = analyzer;
  if (!MODES.has(mode)) return `this bridge does not know the mode ${mode}`;
  if (line.transport !== "tcp-client" && !allowedPorts.has(normalPort(line.port))) {
    return `${line.port} is not ticked in the Gini Lab Bridge app, so it stays closed`;
  }
  if (!listDrivers().includes(model.driver)) {
    return `this bridge has no driver named ${model.driver}`;
  }
  if (mode === MODE.LISTEN && line.transport !== "serial") {
    return "Listen only works on a serial tap, not on a network line";
  }
  return null;
}

export function planLines(analyzers, { lines, pcMode, allowedPorts }) {
  const taken = new Map();
  return analyzers.map((configured) => {
    const analyzer = permitted(withLine(configured, lines), pcMode);
    if (analyzer.mode === MODE.OFF) return { configured, analyzer, reason: null };
    const port = analyzer.line.transport === "tcp-client" ? null : normalPort(analyzer.line.port);
    const owner = taken.get(port);
    const reason =
      refusal(analyzer, allowedPorts) ?? (owner ? `${port} is already used by ${owner}` : null);
    if (port && !reason) taken.set(port, analyzer.name);
    return { configured, analyzer, reason };
  });
}

export class Bridge {
  constructor({
    local,
    client,
    log,
    version,
    pollMs = 60000,
    statusMs = 3000,
    orderTimeoutMs = 5000,
    lineOptions = {},
    outboxOptions = {},
    printOrderOptions = {},
  }) {
    this.local = local;
    this.client = client;
    this.log = log;
    this.version = version;
    this.pollMs = pollMs;
    this.orderTimeoutMs = orderTimeoutMs;
    this.lineOptions = lineOptions;
    this.cachePath = join(local.dataDir, "config-cache.json");
    this.configVersion = 0;
    this.lines = new Map();
    this.refused = new Map();
    this.plan = [];
    this.contactAt = null;
    this.contactError = null;
    this.startedAt = new Date().toISOString();
    this.statusPath = join(local.dataDir, "status.json");
    this.statusMs = statusMs;
    this.statusTimer = null;
    this.timer = null;
    this.stopped = false;
    this.orderCache = new OrderCache({
      path: join(local.dataDir, "orders-cache.json"),
      client,
      log,
    });
    this.outbox = new Outbox({
      dir: join(local.dataDir, "outbox"),
      send: (payload) => client.results(payload),
      log,
      ...outboxOptions,
    });
    this.activity = new Activity({ path: join(local.dataDir, "activity.json"), log });
    this.beating = Promise.resolve();
    this.printOrders = new PrintOrders({
      client,
      log,
      activity: this.activity,
      active: () => this.usesHostQuery(),
      lineFor: (analyzerId) => this.lines.get(analyzerId),
      ...printOrderOptions,
    });
  }

  async start() {
    this.outbox.start();
    this.saveStatus();
    this.statusTimer = setInterval(() => this.saveStatus(), this.statusMs);
    if (!(await this.refresh())) {
      const cached = this.cachedConfig();
      if (cached) {
        this.log.warn("Scribe is not reachable. Starting with the last known settings");
        await this.apply(cached);
      }
    }
    this.printOrders.start();
    await this.tick();
  }

  cachedConfig() {
    try {
      return readJson(this.cachePath);
    } catch {
      return null;
    }
  }

  usesHostQuery() {
    return [...this.lines.values()].some((line) => line.analyzer.mode === MODE.HOST_QUERY);
  }

  takingOrders() {
    return [...this.lines.values()]
      .filter((line) => line.analyzer.mode === MODE.HOST_QUERY && line.driver.buildOrderDownload)
      .map((line) => line.analyzer.id);
  }

  async tick() {
    if (this.stopped) return;
    await this.beat();
    if (this.usesHostQuery()) await this.orderCache.refresh();
    if (this.stopped) return;
    this.timer = setTimeout(async () => {
      await this.refresh();
      await this.tick();
    }, this.pollMs);
  }

  async refresh() {
    try {
      const config = await this.client.config();
      this.contactAt = new Date().toISOString();
      this.contactError = null;
      await this.apply(config);
      writeJsonAtomic(this.cachePath, config);
      return true;
    } catch (error) {
      this.contactError = error.message;
      this.log.warn(`Settings could not be refreshed: ${error.message}`);
      return false;
    }
  }

  async apply(config) {
    const wanted = new Map();
    const plan = planLines(config.analyzers, this.local);
    for (const { analyzer, reason } of plan) {
      if (analyzer.mode === MODE.OFF) continue;
      if (!reason) {
        wanted.set(analyzer.id, analyzer);
        this.refused.delete(analyzer.id);
        continue;
      }
      if (this.refused.get(analyzer.id) !== reason) {
        this.log.error(`${analyzer.name} was not started: ${reason}`);
      }
      this.refused.set(analyzer.id, reason);
    }
    for (const id of this.refused.keys()) {
      if (!config.analyzers.some((a) => a.id === id && a.mode !== MODE.OFF))
        this.refused.delete(id);
    }
    const stopping = [...this.lines.values()].filter(
      (line) => JSON.stringify(line.analyzer) !== JSON.stringify(wanted.get(line.analyzer.id)),
    );
    await Promise.all(
      stopping.map(async (line) => {
        await line.stop();
        this.lines.delete(line.analyzer.id);
        this.log.info(`${line.analyzer.name}: ${line.analyzer.line.port} is closed`);
      }),
    );
    for (const analyzer of wanted.values()) {
      if (this.stopped || this.lines.has(analyzer.id)) continue;
      const line = new AnalyzerLine({
        analyzer,
        log: this.log,
        lookupOrder: (query) => this.lookupOrder(analyzer, query),
        onSamples: (samples, records) => this.keep(analyzer, samples, records),
        onUnreadable: (records, reason) => this.keepUnreadable(analyzer, records, reason),
        onAnswer: (answer) => this.noteAnswer(analyzer, answer),
        onContact: () => this.contactChanged(),
        ...this.lineOptions,
      });
      this.lines.set(analyzer.id, line);
      await line.start();
    }
    this.configVersion = config.configVersion;
    this.plan = plan;
    this.saveStatus();
  }

  async lookupOrder(analyzer, query) {
    try {
      const order = await this.client.order(analyzer.id, query.sampleId, this.orderTimeoutMs);
      return { tests: order.tests ?? [], names: order.names ?? [], reply: order.reply };
    } catch (error) {
      if (error.permanent) throw error;
      const saved = this.orderCache.lookup(query.sampleId, analyzer.model.code);
      if (!saved) throw error;
      this.log.warn(
        `${analyzer.name}: Scribe could not be asked (${error.message}); answered ${query.sampleId} from the saved order copy`,
      );
      return saved;
    }
  }

  noteAnswer(analyzer, { query, tests, names, error }) {
    if (analyzer.mode !== MODE.HOST_QUERY) return;
    this.activity.answered(analyzer, {
      query,
      tests,
      names,
      problem: error ? problemOf(error) : null,
    });
    if (!error) {
      this.log.info(`${analyzer.name}: asked about a tube and got ${tests.length} test code(s)`);
    }
  }

  contactChanged() {
    this.saveStatus();
    if (!this.stopped) this.beat({ followSettings: false });
  }

  keep(analyzer, samples, records) {
    const listenOnly = analyzer.mode === MODE.LISTEN;
    for (const sample of samples ?? []) {
      const { payloads, unusable } = payloadsFor(analyzer.id, sample, { listenOnly });
      if (unusable) this.log.warn(`${analyzer.name}: ${unusable} values had an unusable test code`);
      if (!payloads.length) {
        if (sample.results?.length) {
          this.keepUnreadable(
            analyzer,
            records,
            "No value in the message had a readable test code",
          );
        }
        continue;
      }
      for (const payload of payloads) this.outbox.add(payload);
      const count = payloads.reduce((n, p) => n + p.sample.results.length, 0);
      this.log.info(`${analyzer.name}: ${count} values received`);
      this.activity.received(analyzer, sample.sampleId, [
        ...new Set(payloads.flatMap((p) => p.sample.results.map((result) => result.code))),
      ]);
    }
  }

  keepUnreadable(analyzer, records, reason) {
    if (!holdsResults(records)) return;
    const listenOnly = analyzer.mode === MODE.LISTEN;
    this.outbox.add(unreadablePayload(analyzer.id, records, reason, { listenOnly }));
    this.log.error(`${analyzer.name}: a result message was kept for Scribe to show: ${reason}`);
  }

  statuses() {
    return [
      ...[...this.lines.values()].map((line) => line.status()),
      ...[...this.refused.keys()].map((id) => ({
        id,
        linkState: "error",
        lastMessageAt: null,
        contact: CONTACT.NONE,
        heardAt: null,
        discarded: 0,
      })),
    ];
  }

  saveStatus(running = true) {
    const status = {
      running,
      version: this.version,
      mode: this.local.pcMode,
      startedAt: this.startedAt,
      updatedAt: new Date().toISOString(),
      scribe: { contactAt: this.contactAt, error: this.contactError },
      outbox: this.outbox.counts(),
      orderCopy: { count: this.orderCache.size, refreshedAt: this.orderCache.refreshedAt },
      analyzers: this.plan.map(({ configured, analyzer }) => {
        const line = this.lines.get(analyzer.id);
        return {
          name: analyzer.name,
          port: analyzer.line.port,
          id: analyzer.id,
          scribeMode: configured.mode,
          mode: line ? line.analyzer.mode : MODE.OFF,
          linkState: line ? line.linkState : "off",
          lastMessageAt: line?.lastMessageAt ?? null,
          lastOrderAt: line?.lastOrderAt ?? null,
          contact: line?.contact ?? CONTACT.NONE,
          heardAt: line?.heardAt ?? null,
          discarded: line?.discarded ?? 0,
          problem: this.refused.get(analyzer.id) ?? line?.problem ?? null,
        };
      }),
    };
    try {
      writeJsonAtomic(this.statusPath, status);
    } catch (error) {
      this.log.warn(`The status file could not be written: ${error.message}`);
    }
  }

  beat(options) {
    this.beating = this.beating.then(() => this.sendStatus(options));
    return this.beating;
  }

  async sendStatus({ followSettings = true } = {}) {
    try {
      const { configVersion } = await this.client.heartbeat({
        version: this.version,
        drivers: listDrivers(),
        configVersion: this.configVersion,
        outbox: this.outbox.counts(),
        takesOrders: this.takingOrders(),
        analyzers: this.statuses(),
      });
      if (followSettings && configVersion !== this.configVersion) await this.refresh();
    } catch (error) {
      this.log.warn(`Scribe did not get the status: ${error.message}`);
    }
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    await Promise.all([
      this.printOrders.stop(),
      ...[...this.lines.values()].map((line) => line.stop()),
    ]);
    this.lines.clear();
    await this.outbox.stop();
    clearInterval(this.statusTimer);
    this.saveStatus(false);
  }
}

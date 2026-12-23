import { AstmLink, FRAMING, LinkError, ROLE } from "../astm/link.js";
import { AstmTap } from "../astm/tap.js";
import { MESSAGE_KIND, createDriver } from "../drivers/index.js";
import { HostSession } from "../host/session.js";
import { SERIAL, openTransport } from "./transport.js";

export const MODE = Object.freeze({
  OFF: "off",
  LISTEN: "listen",
  RESULTS_ONLY: "results_only",
  HOST_QUERY: "host_query",
});

export const CONTACT = Object.freeze({ NONE: "none", TALKING: "talking", SILENT: "silent" });

const FORMAT_NAME = Object.freeze({
  [FRAMING.PLAIN]: "plain records (ASTM E1381-95)",
  [FRAMING.FRAMED]: "framed messages (ASTM E1381-02)",
});

export class AnalyzerLine {
  constructor({
    analyzer,
    lookupOrder,
    onSamples,
    onUnreadable = () => {},
    onAnswer = () => {},
    onContact = () => {},
    log,
    open = openTransport,
    minRetryMs = 5000,
    maxRetryMs = 60000,
    finishWaitMs = 30000,
    replyMarginMs = 2000,
    noiseLogEveryMs = 60000,
    tapIdleMs,
    padTubeNumber = true,
    serial,
    protocol = {},
  }) {
    this.analyzer = analyzer;
    this.listenOnly = analyzer.mode === MODE.LISTEN;
    this.lookupOrder = lookupOrder;
    this.onSamples = onSamples;
    this.onUnreadable = onUnreadable;
    this.onAnswer = onAnswer;
    this.onContact = onContact;
    this.log = log;
    this.open = open;
    this.minRetryMs = minRetryMs;
    this.maxRetryMs = maxRetryMs;
    this.retryMs = minRetryMs;
    this.finishWaitMs = finishWaitMs;
    this.replyMarginMs = replyMarginMs;
    this.noiseLogEveryMs = noiseLogEveryMs;
    this.tapIdleMs = tapIdleMs;
    this.padTubeNumber = padTubeNumber;
    this.serial = serial;
    this.protocol = protocol;
    this.linkState = "disconnected";
    this.lastMessageAt = null;
    this.lastOrderAt = null;
    this.contact = CONTACT.NONE;
    this.heardAt = null;
    this.discarded = 0;
    this.problem = null;
    this.link = null;
    this.transport = null;
    this.timer = null;
    this.stopped = false;
    this.noiseLoggedAt = 0;
    this.noiseBytes = 0;
    this.framing = null;
    this.network = analyzer.line.transport !== SERIAL;
    this.driver = createDriver(analyzer.model.driver);
    const qualitative = new Set(analyzer.qualitativeCodes ?? []);
    this.isQualitative = (code) => qualitative.has(code);
  }

  async start() {
    if (this.stopped) return;
    try {
      const transport = await this.open(this.analyzer.line, {
        listenOnly: this.listenOnly,
        serial: this.serial,
        onStream: (stream) => this.attach(stream),
      });
      if (this.stopped) {
        transport.close();
        return;
      }
      this.transport = transport;
      this.problem = null;
      this.retryMs = this.minRetryMs;
      if (transport.stream) this.attach(transport.stream);
      else this.linkState = "listening";
      this.log.info(
        `${this.analyzer.name}: ${this.analyzer.line.port} is open (${this.analyzer.mode})`,
      );
    } catch (error) {
      this.linkState = "error";
      this.problem = error.message;
      this.log.warn(
        `${this.analyzer.name}: ${this.analyzer.line.port} did not open: ${error.message}`,
      );
      this.retry();
    }
  }

  retry() {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.start(), this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, this.maxRetryMs);
  }

  heard() {
    this.heardAt = new Date().toISOString();
    this.setContact(CONTACT.TALKING);
  }

  setContact(contact) {
    if (this.contact === contact) return;
    this.contact = contact;
    if (contact === CONTACT.TALKING)
      this.log.info(`${this.analyzer.name}: the machine is answering`);
    else this.log.warn(`${this.analyzer.name}: the machine does not answer`);
    this.onContact();
  }

  attach(stream) {
    const link = this.listenOnly ? this.tap(stream) : this.converse(stream);
    this.link = link;
    this.linkState = this.listenOnly ? "listening" : "connected";
    if (stream.remoteAddress) {
      this.log.info(`${this.analyzer.name}: connected to ${stream.remoteAddress}`);
    }
    link.on("discarded", ({ reason, records }) => {
      this.discarded += 1;
      this.log.warn(`${this.analyzer.name}: a message was dropped, ${reason}`);
      this.onUnreadable(records, reason);
    });
    link.on("noise", ({ bytes }) => this.unreadableBytes(bytes));
    link.on("heard", () => this.heard());
    link.on("send-failed", ({ code }) => {
      if (code === "no-response") this.setContact(CONTACT.SILENT);
    });
    link.on("message", () => {
      this.heard();
      this.lastMessageAt = new Date().toISOString();
      this.linkState = "connected";
    });
    link.on("close", () => {
      if (this.link !== link) return;
      this.link = null;
      const server = Boolean(this.transport?.server);
      this.linkState = server ? "listening" : "disconnected";
      if (this.stopped || server) return;
      this.log.warn(`${this.analyzer.name}: the line closed`);
      this.transport = null;
      this.retry();
    });
  }

  tap(stream) {
    const tap = new AstmTap(stream, { idleTimeoutMs: this.tapIdleMs });
    tap.on("message", (records) => {
      try {
        if (this.driver.describe(records).kind !== MESSAGE_KIND.RESULTS) return;
        const isQualitative = this.isQualitative;
        this.onSamples(this.driver.parseResults(records, { isQualitative }), records);
      } catch (error) {
        this.failed(error, records);
      }
    });
    return tap;
  }

  unreadableBytes(bytes) {
    this.noiseBytes += bytes;
    if (Date.now() - this.noiseLoggedAt < this.noiseLogEveryMs) return;
    this.noiseLoggedAt = Date.now();
    const advice = this.network
      ? "Check that the host format on the machine is ASTM"
      : "Check the line speed and parity";
    this.log.warn(`${this.analyzer.name}: ${this.noiseBytes} unreadable bytes. ${advice}`);
    this.noiseBytes = 0;
  }

  usesFraming(framing) {
    if (this.framing === framing) return;
    this.framing = framing;
    this.log.info(`${this.analyzer.name}: the machine sends ${FORMAT_NAME[framing]}`);
  }

  converse(stream) {
    const link = new AstmLink(stream, {
      ...this.protocol,
      role: ROLE.HOST,
      framing: this.network ? FRAMING.AUTO : FRAMING.FRAMED,
    });
    link.on("framing", (framing) => this.usesFraming(framing));
    const session = new HostSession({
      link,
      driver: this.driver,
      isQualitative: this.isQualitative,
      replyBudgetMs: Math.max(1000, this.analyzer.model.queryTimeoutS * 1000 - this.replyMarginMs),
      lookupOrder: async (query) =>
        this.analyzer.mode === MODE.HOST_QUERY ? this.lookupOrder(query) : null,
      onResults: async (samples, records) => this.onSamples(samples, records),
    });
    session.on("error", (error, records) => this.failed(error, records));
    session.on("answered", (answer) => {
      if (answer.tests.length) this.lastOrderAt = new Date().toISOString();
      this.onAnswer(answer);
    });
    session.on("answer-failed", (answer) => this.onAnswer(answer));
    session.on("lookup-failed", ({ error }) =>
      this.log.warn(`${this.analyzer.name}: order lookup failed: ${error.message}`),
    );
    return link;
  }

  async sendOrder({ accession, specimen, tests }) {
    if (this.analyzer.mode !== MODE.HOST_QUERY || !this.link) {
      throw new LinkError("closed", `${this.analyzer.line.port} is not open for orders`);
    }
    if (!this.driver.buildOrderDownload) {
      throw new Error(`the ${this.analyzer.model.driver} driver cannot send orders`);
    }
    await this.link.send(
      this.driver.buildOrderDownload({
        modelCode: this.analyzer.model.code,
        sampleId: accession,
        specimen,
        tests,
        padSampleId: this.padTubeNumber,
      }),
    );
    this.lastOrderAt = new Date().toISOString();
  }

  failed(error, records) {
    this.discarded += 1;
    this.log.error(`${this.analyzer.name}: a message could not be handled: ${error.message}`);
    this.onUnreadable(records, `The message could not be read: ${error.message}`);
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    const until = Date.now() + this.finishWaitMs;
    while (this.link?.busy && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    this.link?.close();
    this.transport?.close();
    this.transport = null;
    this.linkState = "off";
  }

  status() {
    return {
      id: this.analyzer.id,
      linkState: this.linkState,
      lastMessageAt: this.lastMessageAt,
      contact: this.contact,
      heardAt: this.heardAt,
      discarded: this.discarded,
    };
  }
}

import { once } from "node:events";
import { AstmLink, ROLE } from "../../src/astm/link.js";
import { Cable } from "../../src/sim/cable.js";

export const FAST = Object.freeze({
  noResponseMs: 150,
  busyRetryMs: 20,
  contentionRetryMs: 15,
  receiveTimeoutMs: 150,
});

export function pair({ timers = FAST, cable = new Cable() } = {}) {
  const host = new AstmLink(cable.a, { role: ROLE.HOST, timers });
  const instrument = new AstmLink(cable.b, { role: ROLE.INSTRUMENT, timers });
  return { cable, host, instrument };
}

export const nextMessage = async (link) => (await once(link, "message"))[0];

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

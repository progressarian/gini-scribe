import { createBioradDriver } from "./biorad.js";
import { createCobasDriver } from "./cobas.js";
import { createSysmexDriver } from "./sysmex.js";

export const DRIVER_METHODS = Object.freeze([
  "describe",
  "parseQuery",
  "buildOrderReply",
  "parseResults",
  "isQc",
]);

const factories = new Map();

export function registerDriver(name, factory) {
  if (factories.has(name)) throw new Error(`Driver ${name} is already registered`);
  factories.set(name, factory);
}

export function createDriver(name, options = {}) {
  const factory = factories.get(name);
  if (!factory)
    throw new Error(`No driver named ${name}. Known drivers: ${listDrivers().join(", ")}`);
  const driver = factory(options);
  const missing = DRIVER_METHODS.filter((method) => typeof driver[method] !== "function");
  if (missing.length) throw new Error(`Driver ${name} is missing ${missing.join(", ")}`);
  return driver;
}

export const listDrivers = () => [...factories.keys()];

registerDriver("cobas", createCobasDriver);
registerDriver("sysmex", createSysmexDriver);
registerDriver("biorad", createBioradDriver);

export { MESSAGE_KIND, astmTimestamp } from "./cobas.js";
export { ORDER_REPLY } from "./sysmex.js";

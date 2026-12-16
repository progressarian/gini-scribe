import { assertTestDatabase } from "../setup/guard.mjs";

assertTestDatabase(process.env.DATABASE_URL);

const { replies, action } = JSON.parse(process.argv[2]);
const requests = [];
const logs = [];

console.log = (...args) => logs.push(args.join(" "));
globalThis.fetch = async (url) => {
  requests.push(new URL(url).pathname);
  const reply = replies.shift();
  if (!reply) throw new Error("No stubbed reply left");
  return new Response(reply.body, { status: reply.status, headers: reply.headers });
};

const client = await import("../../server/services/healthray/client.js");
const actions = {
  doctors: () => client.fetchDoctors(),
  bill: () => client.fetchPatientTransactions("1"),
  billThenDoctors: async () => {
    const bill = await client.fetchPatientTransactions("1").catch((e) => e);
    return { billRefused: !!bill.billReadsBlocked, doctors: await client.fetchDoctors() };
  },
};

let result = null;
let failure = null;
try {
  result = await actions[action]();
} catch (e) {
  failure = { message: e.message, blocked: !!e.healthrayBlocked };
}
await new Promise((resolve) => setTimeout(resolve, 50));
process.stdout.write(`\nPROBE:${JSON.stringify({ requests, logs, result, failure })}`, () =>
  process.exit(0),
);

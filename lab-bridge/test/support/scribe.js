import { createServer } from "node:http";
import { once } from "node:events";

export const KEY = `glb_${"a1".repeat(6)}_${"k".repeat(43)}`;

export const serialAnalyzer = (overrides = {}) => ({
  id: 1,
  name: "e411",
  section: null,
  mode: "listen",
  model: {
    code: "cobas-e411",
    driver: "cobas",
    maxBarcodeLength: 22,
    queryTimeoutS: 10,
    noOrderReply: "no_order",
  },
  line: {
    transport: "serial",
    port: "COM7",
    host: null,
    baud: 9600,
    dataBits: 8,
    parity: "none",
    stopBits: 1,
  },
  qualitativeCodes: [],
  ...overrides,
});

export async function fakeScribe(config) {
  const state = { config, results: new Map(), posts: 0, beats: [], fail: null };
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.headers["x-bridge-key"] !== KEY) return send(401, { error: "bad key" });
    if (req.url.endsWith("/config")) return send(200, state.config);
    if (req.url.endsWith("/heartbeat")) {
      state.beats.push(JSON.parse(text));
      return send(200, { configVersion: state.config.configVersion });
    }
    if (req.url.endsWith("/results")) {
      const body = JSON.parse(text);
      state.posts += 1;
      const failure = state.fail?.(body);
      if (failure) return send(failure.status, failure.body);
      state.results.set(body.idempotencyKey, body);
      return send(202, { intakeId: state.results.size });
    }
    return send(200, { found: true, tests: [{ code: "10" }], reply: "order" });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    state,
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

export async function until(check, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${check}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

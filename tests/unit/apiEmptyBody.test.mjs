import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";

const express = createRequire(new URL("../../server/package.json", import.meta.url))("express");
const clientUrl = new URL("../../src/services/api.js", import.meta.url).href;

let server;
let api;

before(async () => {
  const app = express();
  app.use(express.json());
  app.all("/echo", (req, res) => res.json({ body: req.body ?? null, query: req.query }));
  app.use((error, req, res, next) => res.status(error.status).json({ error: error.type }));
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });

  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.window = {
    location: { origin: `http://127.0.0.1:${server.address().port}`, pathname: "/" },
  };
  registerHooks({
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context);
      if (url !== clientUrl) return loaded;
      return { ...loaded, source: String(loaded.source).replaceAll("import.meta.env", "({})") };
    },
  });
  ({ default: api } = await import(clientUrl));
});

after(() => server?.close());

for (const method of ["post", "put", "patch"]) {
  test(`${method} with a null body is accepted and keeps its query`, async () => {
    const { status, data } = await api[method]("/echo", null, {
      params: { doctor: 7 },
      silentError: true,
    });
    assert.equal(status, 200);
    assert.deepEqual(data.query, { doctor: "7" });
  });
}

test("a real body reaches the server unchanged", async () => {
  const body = { nextVisit: null, days: 25 };
  const { data } = await api.post("/echo", body, { silentError: true });
  assert.deepEqual(data.body, body);
});

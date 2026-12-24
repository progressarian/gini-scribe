import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { jsonBody } from "../../server/middleware/jsonBody.js";

const express = createRequire(new URL("../../server/package.json", import.meta.url))("express");

let server;

before(async () => {
  const app = express();
  app.use(jsonBody({ limit: "1kb" }));
  app.post("/echo", (req, res) => res.json({ body: req.body }));
  app.use((error, req, res, next) => res.status(error.status).json({ type: error.type }));
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
});

after(() => server?.close());

const send = async (body) => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/echo`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
  return { status: res.status, data: await res.json() };
};

test("a null body from an old browser tab is read as empty", async () => {
  assert.deepEqual(await send("null"), { status: 200, data: { body: {} } });
});

test("objects, arrays and empty objects are unchanged", async () => {
  for (const body of [{ a: null }, [1, 2], {}]) {
    assert.deepEqual(await send(JSON.stringify(body)), { status: 200, data: { body } });
  }
});

test("a request with no body is accepted", async () => {
  assert.equal((await send(undefined)).status, 200);
});

test("bare values and broken JSON are still refused", async () => {
  for (const body of ["5", '"text"', "true", "false", "{oops"]) {
    assert.deepEqual(await send(body), { status: 400, data: { type: "entity.parse.failed" } });
  }
});

test("an oversized body is still refused", async () => {
  const { status, data } = await send(JSON.stringify({ a: "x".repeat(2000) }));
  assert.equal(status, 413);
  assert.equal(data.type, "entity.too.large");
});

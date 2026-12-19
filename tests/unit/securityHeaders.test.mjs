import test from "node:test";
import assert from "node:assert/strict";

process.env.CORS_ORIGINS = "https://scribe.example.com/, https://flow.example.com";
const { corsPolicy, framePolicy, parseOrigins } =
  await import("../../server/middleware/securityHeaders.js");

const allowedFor = (origin) => {
  const headers = {};
  const res = {
    setHeader: (k, v) => (headers[k] = v),
    getHeader: (k) => headers[k],
  };
  corsPolicy({ method: "GET", headers: { origin } }, res, () => {});
  return headers["Access-Control-Allow-Origin"];
};

test("only the listed websites are allowed", () => {
  assert.equal(allowedFor("https://scribe.example.com"), "https://scribe.example.com");
  assert.equal(allowedFor("https://evil.example.com"), undefined);
});

test("an empty setting means no list", () => {
  assert.deepEqual(parseOrigins(""), []);
  assert.deepEqual(parseOrigins(undefined), []);
});

test("pages are always frame-protected, files only once the websites are known", () => {
  assert.equal(framePolicy("/login", []), "frame-ancestors 'self'");
  assert.equal(framePolicy("/api/documents/1/file", []), null);
  assert.equal(framePolicy("/api/x", ["https://a.in"]), "frame-ancestors 'self' https://a.in");
});

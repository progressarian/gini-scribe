import assert from "node:assert/strict";
import test from "node:test";

const load = async (key) => {
  if (key) process.env.AADHAAR_ENCRYPTION_KEY = key;
  else delete process.env.AADHAAR_ENCRYPTION_KEY;
  return import(`../../server/utils/aadhaarCrypt.js?key=${key || "none"}`);
};

const NUMBER = "123456789012";

test("an ID number is refused when the key is missing", async () => {
  const { encryptAadhaar } = await load(null);
  assert.throws(
    () => encryptAadhaar(NUMBER),
    (e) => e.status === 409 && !e.message.includes(NUMBER),
  );
  assert.equal(encryptAadhaar(null), null);
});

test("a clinical save skips the number instead of failing or storing it", async () => {
  const { encryptAadhaarOrSkip } = await load(null);
  assert.equal(encryptAadhaarOrSkip(NUMBER, "test"), null);
});

test("with a key the number is encrypted and reads back masked", async () => {
  const { encryptAadhaar, encryptAadhaarOrSkip, decryptAadhaar, decryptAadhaarFull } = await load(
    "ab".repeat(32),
  );
  const stored = encryptAadhaar(NUMBER);
  assert.ok(!stored.includes(NUMBER));
  assert.equal(decryptAadhaarFull(stored), NUMBER);
  assert.equal(decryptAadhaar(stored), "XXXX XXXX 9012");
  assert.equal(decryptAadhaarFull(encryptAadhaarOrSkip(NUMBER, "test")), NUMBER);
});

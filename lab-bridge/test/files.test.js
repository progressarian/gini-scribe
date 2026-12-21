import { test } from "node:test";
import assert from "node:assert/strict";
import { replaceFile } from "../src/bridge/files.js";

const locked = (code) => Object.assign(new Error(code), { code });

test("a file that Windows locks for a moment is saved on a later try", () => {
  let tries = 0;
  const rename = () => {
    tries += 1;
    if (tries < 4) throw locked("EPERM");
  };
  replaceFile("a", "b", { rename, wait: () => {} });
  assert.equal(tries, 4);
});

test("a file that stays locked, or fails for another reason, is reported", () => {
  let tries = 0;
  const failing = (code) => () => {
    tries += 1;
    throw locked(code);
  };
  assert.throws(() => replaceFile("a", "b", { rename: failing("EPERM"), wait: () => {} }), /EPERM/);
  assert.equal(tries, 20);
  tries = 0;
  assert.throws(
    () => replaceFile("a", "b", { rename: failing("ENOSPC"), wait: () => {} }),
    /ENOSPC/,
  );
  assert.equal(tries, 1);
});

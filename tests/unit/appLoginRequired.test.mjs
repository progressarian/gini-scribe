import test, { after } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL = "postgres://unused:unused@127.0.0.1:1/unused";
const { requireAuth } = await import("../../server/middleware/auth.js");
const { default: pool, cronPool } = await import("../../server/config/db.js");

after(() => Promise.allSettled([pool.end(), cronPool.end()]));

const statusFor = (path, who = {}) => {
  let status = "open";
  const res = { status: (code) => ((status = code), res), json: () => res };
  requireAuth({ path, ...who }, res, () => {});
  return status;
};

const CARE_TEAM = "/api/patients/12/care-team";

test("the app calls need a login only once the switch is on", () => {
  delete process.env.PATIENT_APP_LOGIN_REQUIRED;
  assert.equal(statusFor(CARE_TEAM), "open");
  process.env.PATIENT_APP_LOGIN_REQUIRED = "1";
  assert.equal(statusFor(CARE_TEAM), 401);
  assert.equal(statusFor(CARE_TEAM, { patient: { id: 12 } }), "open");
  assert.equal(statusFor("/api/flow/track/abc"), "open");
  delete process.env.PATIENT_APP_LOGIN_REQUIRED;
});

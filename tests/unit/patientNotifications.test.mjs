import test from "node:test";
import assert from "node:assert/strict";
import {
  CAMPAIGN_CATEGORIES,
  NOTIFICATION_CATEGORIES,
  categoryOfKind,
  pushAllowed,
} from "../../shared/patientNotifications.js";

test("every kind belongs to exactly one category", () => {
  const kinds = NOTIFICATION_CATEGORIES.flatMap((c) => c.kinds);
  assert.equal(new Set(kinds).size, kinds.length);
  assert.equal(categoryOfKind("lab_date"), "lab_request");
  assert.equal(categoryOfKind("service_offer"), "booking");
  assert.equal(categoryOfKind("something_new"), "general");
});

test("only offers need the patient to turn phone alerts on", () => {
  const off = NOTIFICATION_CATEGORIES.filter((c) => !pushAllowed(c.value, undefined));
  assert.deepEqual(
    off.map((c) => c.value),
    ["offer"],
  );
  assert.equal(pushAllowed("offer", true), true);
  assert.equal(pushAllowed("lab_report", false), false);
});

test("staff cannot send a message as a lab report", () => {
  assert.equal(
    CAMPAIGN_CATEGORIES.some((c) => c.value === "lab_report"),
    false,
  );
});

import test from "node:test";
import assert from "node:assert/strict";
import {
  APP_PAGE_VALUES,
  CAMPAIGN_CATEGORIES,
  NOTIFICATION_CATEGORIES,
  categoryOfKind,
  defaultPage,
  pushAllowed,
} from "../../shared/patientNotifications.js";

test("every kind belongs to exactly one category", () => {
  const kinds = NOTIFICATION_CATEGORIES.flatMap((c) => c.kinds);
  assert.equal(new Set(kinds).size, kinds.length);
  assert.equal(categoryOfKind("lab_date"), "lab_request");
  assert.equal(categoryOfKind("service_offer"), "booking");
  assert.equal(categoryOfKind("prescription"), "medicine");
  assert.equal(categoryOfKind("prescription_update"), "medicine");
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

test("every message category starts on a page the app has", () => {
  assert.equal(new Set(APP_PAGE_VALUES).size, APP_PAGE_VALUES.length);
  for (const { value } of CAMPAIGN_CATEGORIES)
    assert.ok(APP_PAGE_VALUES.includes(defaultPage(value)), value);
  assert.equal(defaultPage("offer"), "book");
  assert.equal(defaultPage("general"), "notifications");
});

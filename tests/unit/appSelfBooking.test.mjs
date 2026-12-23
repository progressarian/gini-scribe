import test from "node:test";
import assert from "node:assert/strict";
import { appSlotsOf, bookingWindow, datesIn, missedReason } from "../../shared/appSelfBooking.js";
import { appPlacesLeft, patientTypeOf } from "../../shared/slotCapacity.js";

test("the window skips the next 7 days and then runs 30 days", () => {
  const w = bookingWindow("2026-12-23");
  assert.deepEqual(w, { from: "2026-12-31", to: "2027-01-29" });
  assert.equal(datesIn(w).length, 30);
});

test("a blank app number means no app places, unlike the desk limits", () => {
  assert.equal(appPlacesLeft({ caps: { app: null }, counts: { app: 0 } }), 0);
  assert.equal(appPlacesLeft({ caps: { app: 2 }, counts: { app: 1 } }), 1);
  assert.equal(appPlacesLeft({ caps: { app: 1 }, counts: { app: 3 } }), 0);
});

test("only working slots with an app number are offered, taken ones stay listed", () => {
  const slot = (label, extra) => ({
    slot_label: label,
    start_time: "10:00:00",
    end_time: "10:30:00",
    available: true,
    caps: { app: null },
    counts: { app: 0 },
    ...extra,
  });
  const slots = appSlotsOf({
    slots: [
      slot("no number"),
      slot("open", { caps: { app: 2 }, counts: { app: 1 } }),
      slot("taken", { caps: { app: 1 }, counts: { app: 1 } }),
      slot("on leave", { caps: { app: 2 }, available: false, blocked_by: "leave" }),
      slot("desk full only", { caps: { app: 1, new: 1 }, counts: { app: 0, new: 5 } }),
    ],
  });
  assert.deepEqual(
    slots.map((s) => [s.time_slot, s.places_left]),
    [
      ["open", 1],
      ["taken", 0],
      ["desk full only", 1],
    ],
  );
});

test("an app self-booking is its own patient type", () => {
  assert.equal(
    patientTypeOf({ booking_source: "App-Self", patient_id: 7, came_before: true }),
    "app",
  );
  assert.equal(
    patientTypeOf({ booking_source: "App", patient_id: 7, came_before: true }),
    "followup",
  );
});

test("who counts as having missed a visit", () => {
  const today = "2026-12-23";
  const seen = { status: "seen", date: "2026-11-01" };
  assert.deepEqual(missedReason({ upcoming: { id: 1 }, latest: seen, today }), {
    eligible: false,
    reason: "has_upcoming",
  });
  assert.equal(missedReason({ latest: null, today }).reason, "no_visits");
  assert.deepEqual(missedReason({ latest: { status: "no_show" }, today }), {
    eligible: true,
    reason: "missed_visit",
  });
  assert.equal(missedReason({ latest: { status: "scheduled" }, today }).eligible, true);
  assert.deepEqual(
    missedReason({ latest: seen, lastSeen: { follow_up_date: "2026-12-01" }, today }),
    { eligible: true, reason: "follow_up_overdue" },
  );
  assert.equal(
    missedReason({ latest: seen, lastSeen: { follow_up_date: "2026-12-23" }, today }).eligible,
    false,
  );
  assert.equal(missedReason({ latest: seen, lastSeen: {}, today }).reason, "not_missed");
});

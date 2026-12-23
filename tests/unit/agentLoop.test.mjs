import assert from "node:assert/strict";
import test from "node:test";
import { keepLogActions, runAgentLoop } from "../../server/services/agent/agentLoop.js";
import { buildOutgoingMessages, lastReplyText } from "../../server/services/agent/conversations.js";
import { agentPrompt, nowLine } from "../../server/services/agent/prompt.js";

// The tools load routes/opd.js, which starts database jobs on import. A closed
// port means they fail at once and cannot reach a real database from a unit test.
process.env.DATABASE_URL = "postgres://none:none@127.0.0.1:1/none";
const { agentToolsFor, appLevelOf, runAgentTool } =
  await import("../../server/services/agent/toolbox.js");

let ids = 0;
const use = (name, input = {}) => ({ type: "tool_use", id: `t${++ids}`, name, input });
const reply = (message, extra = {}) => use("respond_to_patient", { message, ...extra });
const turn = (...content) => ({ stop_reason: "tool_use", content });
const card = { type: "open_booking", service_id: "physio" };

async function run(turns, userText = "book physio") {
  const sent = [];
  const out = await runAgentLoop({
    messages: [{ role: "user", content: userText }],
    userText,
    call: async (messages) => {
      sent.push(structuredClone(messages));
      return turns.shift();
    },
    runTool: async (name, input) => {
      if (name === "open") return { result: { status: "ok" }, action: card, answersNow: true };
      if (name === "bad") return { result: { error: "closed on Sundays" }, action: card };
      if (name === "log") return { result: {}, action: input, answersNow: true };
      if (name === "boom") throw new Error("relation x does not exist");
      return { result: { data: 1 } };
    },
  });
  return { ...out, sent };
}

test("a popup called together with the reply still opens", async () => {
  const out = await run([turn(use("open"), reply("Opening it"))]);
  assert.deepEqual(out.clientActions, [card]);
  assert.equal(out.text, "Opening it");
  assert.equal(out.sent.length, 1);
});

test("a reply sent before the data was read is asked for again", async () => {
  const out = await run([turn(use("read"), reply("guess")), turn(reply("real answer"))]);
  assert.equal(out.text, "real answer");
  assert.equal(out.sent.length, 2);
});

test("a refused popup is not sent, and the model hears why", async () => {
  const out = await run([turn(use("bad"), reply("Opened!")), turn(reply("Closed on Sundays"))]);
  assert.deepEqual(out.clientActions, []);
  assert.equal(out.text, "Closed on Sundays");
  assert.equal(out.sent[1].at(-1).content[0].is_error, true);
});

test("database errors are not shown to the model", async () => {
  const out = await run([turn(use("boom")), turn(reply("Sorry"))]);
  assert.doesNotMatch(JSON.stringify(out.sent[1]), /relation x/);
});

test("the same popup asked for twice opens once", async () => {
  const out = await run([turn(use("open"), use("read")), turn(use("open"), reply("ok"))]);
  assert.equal(out.clientActions.length, 1);
});

test("every tool call that is saved has its result", async () => {
  const { turnBlocks } = await run([turn(use("read")), turn(use("open"), reply("done"))]);
  const calls = turnBlocks.flatMap((b) => b.content.filter((c) => c.type === "tool_use"));
  const results = turnBlocks.flatMap((b) => b.content.filter((c) => c.type === "tool_result"));
  assert.deepEqual(
    calls.map((c) => c.id),
    results.map((r) => r.tool_use_id),
  );
});

test("chips and disclaimer reach the app, bad chips do not", async () => {
  const out = await run([
    turn(
      reply("hi", {
        disclaimer: "Ask your doctor",
        suggested_chips: [
          { label: "Show trend", type: "ask" },
          { label: "Log", type: "log" },
          { label: "x", type: "explode" },
        ],
      }),
    ),
  ]);
  assert.deepEqual(out.structured.suggested_chips, [{ label: "Show trend", type: "ask" }]);
  assert.equal(out.structured.disclaimer, "Ask your doctor");
});

test("cut-off, refused and plain-text replies always give the patient a message", async () => {
  const cut = await run([{ stop_reason: "max_tokens", content: [use("open")] }]);
  assert.deepEqual(cut.clientActions, []);
  assert.match(cut.text, /shorter/);
  assert.match((await run([{ stop_reason: "refusal", content: [] }])).text, /doctor/);
  const plain = { stop_reason: "end_turn", content: [{ type: "text", text: "Hello" }] };
  assert.equal((await run([plain])).text, "Hello");
  const forever = await run(Array.from({ length: 8 }, () => turn(use("read"))));
  assert.ok(forever.text);
});

test("log cards must match what the patient said", () => {
  const log = (v1) => ({ type: "open_log_modal", logType: "Sugar", v1 });
  assert.deepEqual(keepLogActions([log("180"), log("95"), card], "my sugar is 180"), [
    log("180"),
    card,
  ]);
  assert.deepEqual(keepLogActions([log("180")], "[lang:english] 📝 Logged Sugar: 180"), []);
  assert.deepEqual(keepLogActions([log("65.8")], "145 lbs"), [log("65.8")]);
});

test("the next message still sees Gini's last reply", async () => {
  const first = await run([turn(use("open"), reply("Shall I open physio?"))]);
  const messages = [{ role: "user", content: "physio" }, ...first.turnBlocks];
  assert.match(lastReplyText({ messages }), /Shall I open physio\?/);
  const sent = buildOutgoingMessages({ messages }, { role: "user", content: "yes" });
  assert.match(JSON.stringify(sent), /Shall I open physio\?/);
  assert.doesNotMatch(JSON.stringify(sent), /previous response/);
  assert.match(sent.at(-1).content, /^\[Now: .*\]\nyes$/);
});

test("history cut in the middle of a turn opens with the patient", async () => {
  const first = await run([turn(use("read")), turn(reply("one"))]);
  const messages = [...first.turnBlocks, { role: "user", content: "two" }];
  const sent = buildOutgoingMessages({ messages }, { role: "user", content: "three" });
  assert.equal(sent[0].content, "two");
});

test("the date is India's and is not part of the cached prompt", () => {
  assert.equal(
    nowLine(new Date("2026-12-22T20:00:00Z")),
    "[Now: Wednesday 2026-12-23, 01:30 India time]",
  );
  for (const can of [true, false])
    assert.doesNotMatch(agentPrompt(can), /undefined|20\d\d-\d\d-\d\d/);
});

test("older apps get the reception card and none of the new popups", () => {
  const names = (can) => agentToolsFor(can).map((t) => t.name);
  assert.ok(!names(false).includes("open_booking"));
  assert.ok(names(false).includes("open_reception_chat"));
  assert.ok(names(true).includes("open_booking"));
  assert.equal(new Set(names(true)).size, names(true).length);
  assert.doesNotMatch(agentPrompt(false), /open_booking|open_app_page|open_document/);
});

test("app-only patients can see the menu and book, without hospital data", async () => {
  const ctx = { pool: null, scribePatientId: "0b9f7c1e-1111-4222-8333-444455556666" };
  const go = (name, input = {}) => runAgentTool(name, input, ctx, []);
  assert.equal((await go("show_booking_options")).action.items.length, 5);
  assert.equal((await go("show_booking_options", { category: "doctor" })).action.items.length, 6);
  assert.equal((await go("open_booking", { service_id: "physio" })).action.service_id, "physio");
  assert.match((await go("get_lab_status")).result.error, /without a Gini hospital file/);
  assert.ok((await go("open_booking", { service_id: "dentist" })).result.error);
  assert.ok((await go("open_booking", { service_id: "mri", date: "2020-01-01" })).result.error);
  assert.ok((await go("open_app_page", { page: "admin" })).result.error);
});

test("the newest apps also get the missed-visit screen and filled popups", async () => {
  const names = (level) => agentToolsFor(level).map((t) => t.name);
  assert.deepEqual([appLevelOf(null), appLevelOf(["app_actions_v1"])], [0, 1]);
  assert.equal(appLevelOf(["app_actions_v1", "app_actions_v2"]), 2);
  for (const tool of ["open_self_booking", "get_self_booking"]) {
    assert.ok(names(2).includes(tool));
    assert.ok(!names(1).includes(tool));
  }
  for (const level of [0, 1, 2])
    for (const tool of ["get_notifications", "get_refill_status", "get_bills"])
      assert.ok(names(level).includes(tool));
  assert.equal(new Set(names(2)).size, names(2).length);
  assert.match(agentPrompt(2), /YOU PREPARE, THE PATIENT DECIDES/);
  assert.doesNotMatch(agentPrompt(1), /open_self_booking|get_bills/);
  assert.doesNotMatch(agentPrompt(2), /undefined|20\d\d-\d\d-\d\d/);

  // App-only patients have no hospital file: the new readers say so, and the
  // older app level is refused the doctor list and the new pages.
  const appOnly = { pool: null, scribePatientId: "0b9f7c1e-1111-4222-8333-444455556666" };
  const go = (name, input, level) => runAgentTool(name, input, { ...appOnly, appLevel: level }, []);
  for (const tool of ["get_notifications", "get_refill_status", "get_bills", "get_self_booking"])
    assert.match((await go(tool, {}, 2)).result.error, /without a Gini hospital file/);
  assert.ok((await go("open_self_booking", {}, 2)).result.error);
  assert.ok((await go("open_booking", { service_id: "doctor" }, 1)).result.error);
  assert.ok((await go("open_app_page", { page: "book" }, 1)).result.error);
  assert.equal((await go("open_app_page", { page: "book" }, 2)).action.page, "book");
  const blood = await go(
    "open_booking",
    { service_id: "blood", tests: ["HbA1c", " ", "Lipid Profile"] },
    2,
  );
  assert.deepEqual(blood.action.tests, ["HbA1c", "Lipid Profile"]);
  assert.equal(
    (await go("open_booking", { service_id: "blood", tests: ["HbA1c"] }, 1)).action.tests,
    undefined,
  );
});

import assert from "node:assert/strict";

process.env.ANTHROPIC_API_KEY = "smoke-test-key";
process.env.DATABASE_URL = "postgresql://smoke:smoke@localhost:1/smoke";
for (const name of ["AI_MODEL_SONNET", "AI_MODEL_HAIKU", "AI_MODEL_OPUS", "DOC_CLASSIFIER_MODEL"]) {
  delete process.env[name];
}

const realFetch = globalThis.fetch;
const requests = [];
let reply = { text: "{}" };

globalThis.fetch = async (url, options) => {
  const target = String(url?.url || url);
  if (target.startsWith("http://127.0.0.1")) return realFetch(url, options);
  assert.ok(target.startsWith("https://api.anthropic.com/"), `unexpected request to ${target}`);
  const body = JSON.parse(options.body);
  requests.push(body);
  const given = typeof reply === "function" ? reply(requests.length) : reply;
  const failed = given.status && given.status >= 400;
  const message = failed
    ? { type: "error", error: { type: "api_error", message: "down" } }
    : {
        id: "msg_smoke",
        type: "message",
        role: "assistant",
        model: body.model,
        stop_reason: given.stop || "end_turn",
        usage: { input_tokens: 10, output_tokens: 5 },
        content: given.content || [
          { type: "thinking", thinking: "", signature: "sig" },
          { type: "text", text: given.text },
        ],
      };
  return new Response(JSON.stringify(message), {
    status: given.status || 200,
    headers: { "Content-Type": "application/json" },
  });
};

const SONNET = { model: "claude-sonnet-5-5", thinking: "between_tools" };
const HAIKU = { model: "claude-haiku-5-5", thinking: "disabled" };
const OPUS = { model: "claude-opus-5-5", thinking: undefined };

function assertAccepted(body, expected) {
  assert.equal(body.model, expected.model);
  assert.equal(body.thinking?.type, expected.thinking);
  for (const field of ["temperature", "top_p", "top_k"]) assert.ok(!(field in body), field);
  assert.ok(!["any", "tool"].includes(body.tool_choice?.type), "forced tool_choice");
  assert.notEqual(body.messages.at(-1).role, "assistant", "assistant prefill");
}

let passed = 0;
async function check(name, run) {
  requests.length = 0;
  reply = { text: "{}" };
  await run();
  passed += 1;
  console.log(`ok  ${name}`);
}

const pdf = Buffer.from("%PDF-1.4 smoke");
const pdfBase64 = pdf.toString("base64");
const fakeDb = { query: async () => ({ rows: [] }) };

const { callAnthropic, textOf, thinkingOff, withoutThinking } =
  await import("../services/ai/anthropic.js");

await check("older models get no thinking setting", () => {
  assert.deepEqual(thinkingOff("claude-sonnet-4-6"), {});
  assert.deepEqual(thinkingOff("claude-haiku-4-5"), {});
});

await check("errors keep their HTTP status and retry flag", async () => {
  reply = { status: 529 };
  await assert.rejects(callAnthropic("smoke", { model: "x", messages: [] }), (e) => {
    return e.status === 529 && e.retryable === true;
  });
  reply = { status: 400 };
  await assert.rejects(callAnthropic("smoke", { model: "x", messages: [] }), (e) => {
    return e.status === 400 && e.retryable === false;
  });
});

await check("refusals are rejected and thinking blocks are dropped", () => {
  assert.throws(() => textOf({ stop_reason: "refusal", content: [] }), { status: 422 });
  assert.deepEqual(withoutThinking([{ type: "thinking" }, { type: "text", text: "a" }]), [
    { type: "text", text: "a" },
  ]);
});

const { extractFromFile } = await import("../services/healthray/prescriptionExtractor.js");
await check("scanned prescription", async () => {
  reply = { text: '{"medications":[{"name":"A"}]}' };
  const read = await extractFromFile(pdfBase64, pdf);
  assert.equal(read.medications[0].name, "A");
  assertAccepted(requests[0], SONNET);
  assert.ok(requests[0].system[0].cache_control);
});
await check("scanned prescription refusal fails the read", async () => {
  reply = { text: "{}", stop: "refusal" };
  await assert.rejects(extractFromFile(pdfBase64, pdf));
});

const { extractWithRetry, isExtractableType } = await import("../services/extraction.js");
await check("document extract", async () => {
  reply = { text: '{"panels":[{"tests":[{"test_name":"HbA1c"}]}]}' };
  const { attempts } = await extractWithRetry({
    base64: pdfBase64,
    mediaType: "application/pdf",
    docType: "lab_report",
  });
  assert.equal(attempts, 1);
  assertAccepted(requests[0], SONNET);
});
await check("incomplete document is retried once only", async () => {
  reply = { text: '{"panels":[]}' };
  await assert.rejects(
    extractWithRetry({
      base64: pdfBase64,
      mediaType: "application/pdf",
      docType: "lab_report",
    }),
  );
  assert.equal(requests.length, 2);
});
await check("referral letters are not read as lab reports", () => {
  assert.equal(isExtractableType("referral"), false);
  for (const type of ["lab_report", "prescription", "imaging", "other", null]) {
    assert.equal(isExtractableType(type), true);
  }
});

const { classifyDocumentFile } = await import("../services/documentClassifier.js");
await check("document classify", async () => {
  await classifyDocumentFile({ base64: pdfBase64, mediaType: "application/pdf", attempts: 1 });
  assertAccepted(requests[0], HAIKU);
});

const parser = await import("../services/healthray/parser.js");
await check("HealthRay notes", async () => {
  await parser.readPrescriptionNotes("Patient has diabetes mellitus", "2026-12-01");
  assertAccepted(requests[0], HAIKU);
});
await check("HealthRay notes batch", () => {
  const body = parser.buildHealthrayParseRequest("Patient has diabetes mellitus");
  assertAccepted(body, HAIKU);
});

const { parseBillingPdfWithAi } = await import("../services/healthray/billingExtractor.js");
await check("scanned bill", async () => {
  await parseBillingPdfWithAi(pdf);
  assertAccepted(requests[0], HAIKU);
});

const sideEffects = await import("../services/medication/commonSideEffectsAI.js");
await check("medicine side effects", async () => {
  const effects = [{ name: "Nausea", desc: "Take with food", severity: "common" }];
  reply = { text: JSON.stringify({ common_side_effects: effects }) };
  assert.deepEqual(await sideEffects.generateCommonSideEffects({ name: "Metformin" }), effects);
  assertAccepted(requests[0], SONNET);
  reply = {
    content: [
      {
        type: "tool_use",
        id: "t",
        name: "report_common_side_effects",
        input: { common_side_effects: effects },
      },
    ],
  };
  assert.deepEqual(await sideEffects.generateCommonSideEffects({ name: "Metformin" }), effects);
});

const { generateVisitSummary } = await import("../services/visitSummaryAI.js");
await check("visit summary", async () => {
  reply = { text: "Stable." };
  await generateVisitSummary({ patient: { name: "Test" } });
  assertAccepted(requests[0], SONNET);
});

const { generatePatientSummary } = await import("../services/patientSummaryAI.js");
await check("patient summary reuses an identical request only when asked", async () => {
  reply = { text: '{"body":"You are doing well."}' };
  const visit = { patient: { name: "Test" } };
  await generatePatientSummary(visit, { reuse: true });
  assertAccepted(requests[0], SONNET);
  const { body } = await generatePatientSummary(visit, { reuse: true });
  assert.equal(body, "You are doing well.");
  assert.equal(requests.length, 1);
  await generatePatientSummary(visit);
  assert.equal(requests.length, 2);
});

const { extractPlan } = await import("../services/giniflow/planExtract.js");
await check("floor plan", async () => {
  reply = { text: '{"tests":[],"proposals":[],"unmatched":[],"urgency":null}' };
  await extractPlan(1, "Repeat HbA1c", fakeDb);
  assertAccepted(requests[0], HAIKU);
});

const { parsePaste } = await import("../services/giniflow/rxPaste.js");
await check("pasted prescription", async () => {
  reply = { text: '{"items":[],"unreadable":[]}' };
  await parsePaste(1, "please give the patient something for the sugar", fakeDb);
  assert.ok(requests.length, "model was not asked");
  assertAccepted(requests[0], HAIKU);
});

const { appendTurn } = await import("../services/agent/conversations.js");
await check("assistant checkpoint", async () => {
  reply = { text: "- bullet" };
  const history = Array.from({ length: 40 }, (_, i) => ({
    role: i % 2 ? "assistant" : "user",
    content: `turn ${i}`,
  }));
  await appendTurn(
    fakeDb,
    { id: 1, messages: history, checkpoint_summary: null, summary_covers_n: 0, total_turns: 40 },
    { role: "user", content: "hi" },
    [{ role: "assistant", content: "hello" }],
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  assertAccepted(requests[0], HAIKU);
});

const { zodOutputFormat } = await import("@anthropic-ai/sdk/helpers/zod");
const { formulaFromText } = await import("../services/labCatalog/formulaFromText.js");
await check("lab formula", async () => {
  assert.ok(zodOutputFormat);
  const bodies = [];
  const ai = {
    messages: {
      parse: async (body) => {
        bodies.push(body);
        return { stop_reason: "refusal", parsed_output: null };
      },
    },
  };
  const db = { query: async () => ({ rows: [{ id: 1, name: "TLC", unit: "" }] }) };
  await assert.rejects(formulaFromText(1, { text: "TLC times two" }, db, ai));
  assertAccepted(bodies[0], OPUS);
});

const express = (await import("express")).default;
const aiRoutes = (await import("../routes/ai.js")).default;
const app = express().use(express.json()).use("/api", aiRoutes);
const server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const post = async (path, body) => {
  const resp = await realFetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: resp.status, body: await resp.json() };
};

await check("/ai/complete for both aliases", async () => {
  reply = { text: "done" };
  for (const [model, expected] of [
    ["sonnet", SONNET],
    ["haiku", HAIKU],
    [undefined, HAIKU],
  ]) {
    requests.length = 0;
    const r = await post("/api/ai/complete", {
      model,
      messages: [{ role: "user", content: "hi" }],
    });
    assert.deepEqual(r, { status: 200, body: { text: "done" } });
    assertAccepted(requests[0], expected);
  }
});
await check("/ai/complete never passes on an Anthropic 401", async () => {
  reply = { status: 401 };
  const r = await post("/api/ai/complete", { messages: [{ role: "user", content: "hi" }] });
  assert.equal(r.status, 502);
});
await check("/ai/agent", async () => {
  reply = { text: "Hello there" };
  const r = await post("/api/ai/agent", {
    scribePatientId: 1,
    model: "sonnet",
    messages: [{ role: "user", content: "hello" }],
  });
  assert.equal(r.status, 200);
  assertAccepted(requests[0], SONNET);
  assert.equal(r.body.text, "Hello there");
});
server.close();

const { fileBlock } = await import("../services/ai/images.js");
const sharp = (await import("sharp")).default;
await check("only oversized images are shrunk", async () => {
  const make = async (width, height) =>
    (
      await sharp({ create: { width, height, channels: 3, background: "#fff" } })
        .jpeg()
        .toBuffer()
    ).toString("base64");
  const small = await make(800, 600);
  assert.equal((await fileBlock(small, "image/jpeg")).source.data, small);
  const { source } = await fileBlock(await make(4000, 3000), "image/jpeg");
  const { width, height } = await sharp(Buffer.from(source.data, "base64")).metadata();
  assert.deepEqual([width, height], [1568, 1176]);
  assert.equal((await fileBlock(pdfBase64, "application/pdf")).source.data, pdfBase64);
});

console.log(`\n${passed} checks passed`);
process.exit(0);

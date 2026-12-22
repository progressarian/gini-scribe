// The tool loop behind POST /api/ai/agent. It knows nothing about the database
// or the network: the caller passes `call` (one model request) and `runTool`
// (one tool), so the turn rules can be tested with a scripted model.
import { withoutThinking } from "../ai/anthropic.js";

export const FINAL_TOOL_NAME = "respond_to_patient";
const MAX_STEPS = 8;
const MAX_CHIPS = 3;
const MAX_RESULT_CHARS = 60_000;

const CHIP_TYPES = new Set(["ask", "log", "photo", "symptom"]);
const CHIP_LOG_TYPES = new Set(["BP", "Sugar", "Weight", "Food", "Exercise", "Symptom", "Lab"]);

const TOO_LONG = "Sorry, I could not finish that answer. Please ask me again in a shorter way.";
const DECLINED = "I can't help with that here. Please ask your doctor or the clinic.";
const NO_REPLY = "Sorry, I could not answer that. Please ask me again.";

const textOfBlocks = (blocks) =>
  blocks
    .filter((b) => b.type === "text")
    .map((b) => b.text || "")
    .join("\n")
    .trim();

const parsed = (value) => {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

const firstProposal = (value) => {
  const proposal = parsed(value);
  if (Array.isArray(proposal)) return proposal.map(firstProposal).find(Boolean) || null;
  return proposal && typeof proposal === "object" && proposal.type ? proposal : null;
};

const chipsOf = (value) => {
  const chips = parsed(value);
  if (!Array.isArray(chips)) return [];
  return chips
    .filter(
      (c) =>
        typeof c?.label === "string" &&
        c.label.trim() &&
        CHIP_TYPES.has(c.type) &&
        (c.type !== "log" || CHIP_LOG_TYPES.has(c.logType)),
    )
    .slice(0, MAX_CHIPS)
    .map((c) => ({
      label: c.label.trim(),
      type: c.type,
      ...(c.type === "log" ? { logType: c.logType } : {}),
    }));
};

export function structuredReply(input = {}) {
  return {
    message: typeof input.message === "string" ? input.message : "",
    intent: input.intent || "chat",
    numbers: Array.isArray(input.numbers) ? input.numbers : [],
    log_proposal: firstProposal(input.log_proposal),
    safety_flag: input.safety_flag || "none",
    disclaimer: typeof input.disclaimer === "string" ? input.disclaimer.trim() : "",
    citations: Array.isArray(input.citations) ? input.citations : [],
    suggested_chips: chipsOf(input.suggested_chips),
  };
}

// A log card must match what the patient just said. After a save or a dismiss
// message no card opens at all; otherwise a card whose value the patient did not
// mention is dropped, with 15% slack so converted units (lbs to kg) still match.
export function keepLogActions(actions, userText) {
  const text = (userText || "").replace(/^\[lang:\w+\]\s*/, "").trimStart();
  const isLog = (a) => a?.type === "open_log_modal";
  if (text.startsWith("📝 Logged") || text.startsWith("⏭️ Dismissed"))
    return actions.filter((a) => !isLog(a));
  const said = (text.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  if (!said.length) return actions;
  const near = (value) => {
    const n = value == null || value === "" ? NaN : Number(value);
    return (
      Number.isFinite(n) &&
      said.some((s) => s === n || (s > 0 && Math.abs(s - n) / Math.max(s, n) < 0.15))
    );
  };
  const matching = actions.filter((a) => isLog(a) && (near(a.v1) || near(a.v2)));
  if (!matching.length) return actions;
  return actions.filter((a) => !isLog(a) || matching.includes(a));
}

const unique = (actions) => {
  const seen = new Set();
  return actions.filter((a) => {
    const key = JSON.stringify(a);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const resultBlock = (id, result) => ({
  type: "tool_result",
  tool_use_id: id,
  content: JSON.stringify(result ?? null).slice(0, MAX_RESULT_CHARS),
  ...(result?.error ? { is_error: true } : {}),
});

// call(messages) -> model message
// runTool(name, input, messages) -> { result, action?, answersNow? }
//   answersNow: the reply may be sent without the model reading this result
//   first (a card was queued, a log was saved). A read tool never sets it.
export async function runAgentLoop({ messages, userText, call, runTool }) {
  const conversation = [...messages];
  const turnBlocks = [];
  const toolLog = [];
  const actions = [];

  const finish = (structured) => ({
    structured,
    text: structured.message,
    clientActions: keepLogActions(unique(actions), userText),
    toolLog,
    turnBlocks,
  });
  const finishWithText = (message) => {
    turnBlocks.push({ role: "assistant", content: [{ type: "text", text: message }] });
    return finish(structuredReply({ message }));
  };

  for (let step = 0; step < MAX_STEPS; step++) {
    const data = await call(conversation);
    const blocks = Array.isArray(data.content) ? data.content : [];
    const said = textOfBlocks(blocks);

    if (data.stop_reason === "refusal") return finishWithText(DECLINED);
    const toolUses = blocks.filter((b) => b.type === "tool_use");
    // Tool input is only complete when the model stopped to call a tool.
    if (!toolUses.length || data.stop_reason !== "tool_use") {
      const cutOff = data.stop_reason === "max_tokens" || toolUses.length > 0;
      toolLog.push({ tool: "(no_final_tool)", input: { stop: data.stop_reason }, ok: false });
      return finishWithText(cutOff ? TOO_LONG : said || NO_REPLY);
    }

    conversation.push({ role: "assistant", content: blocks });
    turnBlocks.push({ role: "assistant", content: withoutThinking(blocks) });

    const finalCall = toolUses.find((t) => t.name === FINAL_TOOL_NAME);
    const others = toolUses.filter((t) => t.name !== FINAL_TOOL_NAME);
    const outcomes = await Promise.all(
      others.map(async (t) => {
        try {
          return await runTool(t.name, t.input || {}, conversation);
        } catch (err) {
          console.error(`[agent] ${t.name} failed:`, err?.message || err);
          return {
            result: { error: err?.status < 500 ? err.message : "This is not available right now." },
          };
        }
      }),
    );
    const results = others.map((t, i) => {
      const { result, action } = outcomes[i];
      if (action && !result?.error) actions.push(action);
      toolLog.push({ tool: t.name, input: t.input, ok: !result?.error });
      return resultBlock(t.id, result);
    });

    const ready =
      finalCall &&
      (step === MAX_STEPS - 1 || outcomes.every((o) => o.answersNow && !o.result?.error));
    for (const t of toolUses.filter((u) => u.name === FINAL_TOOL_NAME)) {
      results.push(
        resultBlock(
          t.id,
          ready
            ? { status: "delivered" }
            : { error: "Not sent. Read the other tool results, then call this again." },
        ),
      );
    }
    const resultMessage = { role: "user", content: results };
    conversation.push(resultMessage);
    turnBlocks.push(resultMessage);

    if (ready) {
      toolLog.push({ tool: FINAL_TOOL_NAME, input: finalCall.input, ok: true });
      const structured = structuredReply(finalCall.input);
      if (!structured.message) structured.message = said || NO_REPLY;
      return finish(structured);
    }
  }
  toolLog.push({ tool: "(step_limit)", input: {}, ok: false });
  return finishWithText(NO_REPLY);
}

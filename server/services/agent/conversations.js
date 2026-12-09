// Dr. Gini AI conversation persistence + rolling-checkpoint summarisation.
//
// The patient app only sends the latest user message + a conversation_id.
// We hydrate the thread, run the agent loop in routes/ai.js, then persist
// the new user turn + assistant turn back. When the thread grows beyond
// LIVE_WINDOW turns, the oldest pairs get
// folded into `checkpoint_summary`
// (an LLM-written paragraph) so per-turn token cost stays bounded.

const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuidPatient = (id) => typeof id === "string" && UUID_RE.test(id);

// Fresh in-memory conversation stub for app-only (UUID) patients.
// The agent works normally; rows are just not persisted to agent_conversations
// (which has an integer patient_id column) until the patient is migrated.
const freshConv = () => ({
  id: null,
  messages: [],
  checkpoint_summary: null,
  summary_covers_n: 0,
  total_turns: 0,
});

// Keep the most-recent N message blocks live (a "turn" here = one
// role:user OR role:assistant entry; tool_result entries also count).
// Older blocks get summarised. 16 ≈ 8 back-and-forths.
const LIVE_WINDOW = 16;
// Re-summarise once at least this many *new* blocks have been pushed out
// since the last summary refresh.
const SUMMARISE_EVERY = 8;

// ── Stateless UUID conversation helpers ────────────────────────────────
// For app-only (UUID) patients we can't use the hospital pool's
// agent_conversations table (integer patient_id). Instead we encode the
// live window as a base64 JSON blob prefixed with "uuid:" and round-trip
// it through the client's `conversationId` field. No DB row needed.
const UUID_CONV_PREFIX = "uuid:";

function encodeUuidConv(messages, checkpoint_summary) {
  const payload = {
    messages: (messages || []).slice(-LIVE_WINDOW),
    checkpoint_summary: checkpoint_summary || null,
  };
  return UUID_CONV_PREFIX + Buffer.from(JSON.stringify(payload)).toString("base64");
}

function decodeUuidConv(conversationId) {
  try {
    const raw = Buffer.from(conversationId.slice(UUID_CONV_PREFIX.length), "base64").toString();
    const parsed = JSON.parse(raw);
    return {
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      checkpoint_summary: parsed.checkpoint_summary || null,
    };
  } catch {
    return { messages: [], checkpoint_summary: null };
  }
}

// ── Load / create ─────────────────────────────────────────────────────
export async function getOrCreateConversation(pool, patientId, conversationId) {
  if (isUuidPatient(patientId)) {
    if (typeof conversationId === "string" && conversationId.startsWith(UUID_CONV_PREFIX)) {
      const { messages, checkpoint_summary } = decodeUuidConv(conversationId);
      return { id: null, messages, checkpoint_summary, summary_covers_n: 0, total_turns: 0 };
    }
    return freshConv();
  }
  if (conversationId) {
    const { rows } = await pool.query(
      `SELECT id, messages, checkpoint_summary, summary_covers_n, total_turns
         FROM agent_conversations
        WHERE id = $1 AND patient_id = $2`,
      [conversationId, patientId],
    );
    if (rows[0]) return rows[0];
  }
  // Create a fresh thread.
  const { rows } = await pool.query(
    `INSERT INTO agent_conversations (patient_id, messages, last_message_at)
     VALUES ($1, '[]'::jsonb, NOW())
     RETURNING id, messages, checkpoint_summary, summary_covers_n, total_turns`,
    [patientId],
  );
  return rows[0];
}

// ── Persist the turn pair ─────────────────────────────────────────────
// `userMessage`  — Anthropic-shaped message (role:user) the patient just sent.
// `assistantTurns` — array of role:user (tool_result) + role:assistant
//                    blocks produced during the loop. Persist them all so
//                    the next turn can reference tool_use/tool_result ids.
export async function appendTurn(pool, conversation, userMessage, assistantTurns) {
  // UUID patients — build updated live window and encode it for the client
  // to send back as conversationId on the next turn (stateless checkpoint).
  if (conversation.id === null) {
    const next = [...(conversation.messages || []), userMessage, ...assistantTurns];
    const live = next.slice(-LIVE_WINDOW);
    const summary = conversation.checkpoint_summary || null;
    return {
      messages: live,
      checkpoint_summary: summary,
      __nextConvId: encodeUuidConv(live, summary),
    };
  }
  const rawExisting = Array.isArray(conversation.messages) ? conversation.messages : [];
  // Heal any dangling tool_use from a prior failed turn before appending.
  const existing = sanitizeForAnthropic(rawExisting);
  const next = [...existing, userMessage, ...assistantTurns];

  // Trim to LIVE_WINDOW, but be careful not to break a tool_use ↔
  // tool_result pair. If the first surviving block is a user-role
  // tool_result, drop it too (the matching tool_use was just rotated
  // out, so Anthropic would reject the chain).
  let live = next;
  let droppedCount = 0;
  if (next.length > LIVE_WINDOW) {
    const cutFrom = next.length - LIVE_WINDOW;
    live = next.slice(cutFrom);
    droppedCount = cutFrom;
    while (live.length > 0 && isOrphanToolResult(live[0])) {
      live.shift();
      droppedCount += 1;
    }
  }

  const newTotal = (conversation.total_turns || 0) + 1; // one back-and-forth = one turn
  const needsSummary =
    droppedCount > 0 &&
    droppedCount + (conversation.summary_covers_n || 0) >=
      (conversation.summary_covers_n || 0) + SUMMARISE_EVERY;

  let nextSummary = conversation.checkpoint_summary || null;
  let nextSummaryCovers = conversation.summary_covers_n || 0;
  if (needsSummary) {
    const rotatedOut = next.slice(0, next.length - live.length);
    try {
      nextSummary = await refreshSummary(conversation.checkpoint_summary, rotatedOut);
      nextSummaryCovers = (conversation.summary_covers_n || 0) + rotatedOut.length;
    } catch (e) {
      // Summary failed — keep the old summary. We'd rather lose a bit of
      // long-term context than break the turn.
      console.warn("[agent] checkpoint summary refresh failed:", e?.message || e);
    }
  } else if (droppedCount > 0) {
    nextSummaryCovers = (conversation.summary_covers_n || 0) + droppedCount;
  }

  await pool.query(
    `UPDATE agent_conversations
        SET messages           = $2::jsonb,
            checkpoint_summary = $3,
            summary_covers_n   = $4,
            total_turns        = $5,
            last_message_at    = NOW()
      WHERE id = $1`,
    [conversation.id, JSON.stringify(live), nextSummary, nextSummaryCovers, newTotal],
  );

  return { messages: live, checkpoint_summary: nextSummary };
}

function isOrphanToolResult(block) {
  if (!block || block.role !== "user") return false;
  const content = Array.isArray(block.content) ? block.content : [];
  return content.length > 0 && content.every((c) => c?.type === "tool_result");
}

// ── Summarisation ─────────────────────────────────────────────────────
// Send the rotated-out blocks to Claude Haiku with a strict "compress
// into 4-6 bullets about what matters for future turns" prompt. The
// previous summary is fed in too so context accumulates instead of
// resetting.
async function refreshSummary(previousSummary, rotatedBlocks) {
  if (!ANTHROPIC_KEY) return previousSummary;

  const transcript = rotatedBlocks
    .map((b) => {
      if (typeof b?.content === "string") return `${b.role.toUpperCase()}: ${b.content}`;
      const text = (Array.isArray(b?.content) ? b.content : [])
        .map((c) => {
          if (c?.type === "text") return c.text;
          if (c?.type === "tool_use") return `[tool ${c.name}(${JSON.stringify(c.input)})]`;
          if (c?.type === "tool_result")
            return `[result: ${String(c.content || "").slice(0, 400)}]`;
          return "";
        })
        .filter(Boolean)
        .join("\n");
      return text ? `${b.role.toUpperCase()}: ${text}` : "";
    })
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 12_000);

  const system = `You are summarising a patient↔Dr.Gini-AI chat so the agent can keep context after older turns are rotated out. Output 4-6 short bullets covering ONLY what future turns might need: facts about the patient (preferences, conditions they raised, things they were told to do), explicit decisions, open follow-ups, and any logs the patient said they made. Do NOT recap pleasantries. Do NOT invent. Keep the whole summary under 800 characters.`;

  const userText =
    (previousSummary
      ? `Previous summary (still valid — merge with new info, drop anything contradicted):\n${previousSummary}\n\n`
      : "") +
    `Older turns that were just rotated out of the live window:\n${transcript}\n\nWrite the refreshed summary now.`;

  const resp = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 400,
      system,
      messages: [{ role: "user", content: userText }],
    }),
  });
  if (!resp.ok) throw new Error(`summary http ${resp.status}`);
  const data = await resp.json();
  return ((data.content || []).map((c) => c.text || "").join("") || "").trim() || previousSummary;
}

// ── Build the per-turn Messages array for Anthropic ───────────────────
// Returns the array to pass to Anthropic. The checkpoint_summary is
// prepended as a single synthetic user→assistant pair so the model treats
// it as established context rather than a new instruction.
// Drop trailing assistant tool_use blocks (and their orphan tool_result
// predecessors) from a persisted message list. Anthropic rejects any
// history where a tool_use isn't immediately followed by its matching
// tool_result in the next user message. If a prior turn crashed mid-loop
// or a deploy rotated buggy state into the row, the live tail can end in
// a dangling tool_use — we'd surface "tool_use ids without tool_result
// blocks" to the patient. This heals such rows in place.
function sanitizeForAnthropic(messages) {
  let out = messages.slice();
  // Walk from the end, dropping any trailing assistant message that
  // contains a tool_use block — those would need a tool_result we don't
  // have. If we drop one, the message before it may now be an orphan
  // tool_result, so drop that too. Repeat until the tail is clean.
  while (out.length > 0) {
    const last = out[out.length - 1];
    const lastBlocks = Array.isArray(last?.content) ? last.content : [];
    const hasToolUse = last?.role === "assistant" && lastBlocks.some((c) => c?.type === "tool_use");
    if (hasToolUse) {
      out.pop();
      // Drop the matching tool_result user message if it ended up at
      // the tail (i.e. nothing else is going to consume it).
      while (out.length > 0 && isOrphanToolResult(out[out.length - 1])) out.pop();
      continue;
    }
    break;
  }
  // Also drop any leading orphan tool_result (rotation can leave one
  // at the head when the matching tool_use just rolled out).
  while (out.length > 0 && isOrphanToolResult(out[0])) out.shift();
  return out;
}

// Replace tool_result content in prior-turn blocks with a placeholder.
// The tool_use_id is kept so Anthropic accepts the conversation structure,
// but the actual data values (medicine names, weight readings, etc.) are
// removed so they cannot bleed into the current turn's response.
function redactPriorToolResults(blocks) {
  return blocks.map((block) => {
    if (block.role !== "user") return block;
    const content = Array.isArray(block.content) ? block.content : [];
    if (content.length === 0 || !content.every((c) => c?.type === "tool_result")) return block;
    return {
      ...block,
      content: content.map((c) => ({
        type: "tool_result",
        tool_use_id: c.tool_use_id,
        content: "[prior result — not repeated]",
      })),
    };
  });
}

// After sanitizeForAnthropic, prior user messages often have no following
// assistant response (their tool chains were stripped). Two consequences:
// (1) Anthropic rejects consecutive user-role messages.
// (2) The model sees an "unanswered" question and tries to answer it alongside
//     the current one — the classic context bleed. Insert a minimal placeholder
//     assistant turn after each stranded user block to fix both.
function patchAlternatingRoles(blocks) {
  const out = [];
  for (let i = 0; i < blocks.length; i++) {
    out.push(blocks[i]);
    if (blocks[i].role === "user" && blocks[i + 1]?.role !== "assistant") {
      out.push({ role: "assistant", content: "(previous response)" });
    }
  }
  return out;
}

export function buildOutgoingMessages(conversation, latestUserBlock) {
  const rawLive = Array.isArray(conversation.messages) ? conversation.messages : [];
  const live = sanitizeForAnthropic(rawLive);
  const prefix = [];
  if (conversation.checkpoint_summary) {
    prefix.push(
      {
        role: "user",
        content:
          `[BACKGROUND CONTEXT ONLY — DO NOT RESPOND TO THIS BLOCK.\n` +
          `This is a summary of older rotated-out turns, provided so you have continuity. ` +
          `Use it only to disambiguate the patient's latest message if that message explicitly ` +
          `references something earlier. Otherwise ignore it. Your reply must address the ` +
          `patient's LATEST user message only — do not recap, re-answer, or expand on items ` +
          `from this summary unless the latest message asks about them.]\n\n` +
          conversation.checkpoint_summary,
      },
      {
        role: "assistant",
        content:
          "Understood — treating that as background only. I'll respond to the patient's latest message.",
      },
    );
  }
  // The latest user block was already wrapped by the caller in Messages-API
  // shape ({role:'user', content:string|blocks}).
  //
  // Wrap the latest user message with a hard topic-isolation reminder. The
  // model has repeatedly stitched prior topics (weight / snacks / progress)
  // into responses about unrelated questions, even with strong system-prompt
  // rules — putting the rule right next to the message it must obey is far
  // more effective. The original content (string or blocks) is preserved and
  // only the prefix changes; tool-use blocks (image / document) are kept
  // intact by appending the guard as a leading text block.
  const guardText =
    `[FRESH TURN — YOUR ONLY TASK IS THE PATIENT MESSAGE WRITTEN BELOW THIS LINE. ` +
    `Treat everything above as silent read-only history. ` +
    `Do NOT reference, summarise, revisit, or continue any topic from prior turns ` +
    `unless the patient's message below explicitly mentions it. ` +
    `STRICT — EVERY SENTENCE in your respond_to_patient message must be about the topic asked below. ` +
    `Not just the first sentence — every sentence, including the last. ` +
    `If the question is about weight: zero medicine sentences allowed. ` +
    `If the question is about medicines: zero weight/lab/history sentences allowed. ` +
    `Read your draft before emitting — delete any sentence not directly answering the question below.]\n\n`;
  const guardedLatest = (() => {
    const c = latestUserBlock?.content;
    if (typeof c === "string") {
      return { ...latestUserBlock, content: guardText + c };
    }
    if (Array.isArray(c)) {
      // Prepend a text block before any image/document blocks.
      const firstTextIdx = c.findIndex((b) => b && b.type === "text");
      if (firstTextIdx >= 0) {
        const updated = c.slice();
        updated[firstTextIdx] = {
          ...updated[firstTextIdx],
          text: guardText + (updated[firstTextIdx].text || ""),
        };
        return { ...latestUserBlock, content: updated };
      }
      return {
        ...latestUserBlock,
        content: [{ type: "text", text: guardText.trim() }, ...c],
      };
    }
    return latestUserBlock;
  })();
  return [...prefix, ...redactPriorToolResults(patchAlternatingRoles(live)), guardedLatest];
}

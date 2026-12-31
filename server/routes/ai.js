import { Router } from "express";
import pool from "../config/db.js";
import { runAgentLoop, structuredReply } from "../services/agent/agentLoop.js";
import { agentPrompt } from "../services/agent/prompt.js";
import { agentToolsFor, appLevelOf, runAgentTool } from "../services/agent/toolbox.js";
import {
  getOrCreateConversation,
  appendTurn,
  buildOutgoingMessages,
  lastReplyText,
  withTurnContext,
} from "../services/agent/conversations.js";
import {
  MODELS,
  aiConfigured,
  cachedSystem,
  callAnthropic,
  clientStatus,
  refusalFallback,
  textOf,
} from "../services/ai/anthropic.js";
import { compressMessagesImages } from "../services/ai/images.js";
import { handleError, serviceFailed } from "../utils/errorHandler.js";
import { stripFormPrefix } from "../services/medication/normalize.js";

const router = Router();

// Thinking counts towards max_tokens, so this is far above what a reply needs.
const AGENT_MAX_TOKENS = 8000;
const AGENT_EFFORT = process.env.AI_AGENT_EFFORT || "low";

const OPENAI_KEY = process.env.OPENAI_API_KEY;
const DEEPGRAM_KEY = process.env.DEEPGRAM_API_KEY;

// ─── POST /api/ai/complete ───────────────────────────────────────────
// Generic Claude proxy. Accepts the same shape as the Anthropic Messages API.
// Body: { messages, system?, model?, maxTokens? }
router.post("/ai/complete", async (req, res) => {
  if (!aiConfigured())
    return res.status(503).json({ error: "Anthropic API key not configured on server" });

  const { messages, system, model, maxTokens } = req.body;
  if (!messages || !Array.isArray(messages))
    return res.status(400).json({ error: "messages array is required" });

  const anthropicModel = model === "sonnet" ? MODELS.sonnet : MODELS.haiku;

  try {
    const compressedMessages = await compressMessagesImages(messages);

    const body = {
      model: anthropicModel,
      max_tokens: Math.ceil((maxTokens || 8000) * 1.35),
      messages: compressedMessages,
    };
    if (system) body.system = system;

    const message = await callAnthropic("ai_complete", body);
    res.json({ text: textOf(message) });
  } catch (err) {
    serviceFailed(res, "The AI service", err, clientStatus(err));
  }
});

// ─── POST /api/ai/transcribe ────────────────────────────────────────
// Proxies audio transcription to Deepgram or Whisper.
// Body: multipart/form-data { file, engine (deepgram|whisper), language }
router.post("/ai/transcribe", async (req, res) => {
  // Read raw body as buffer for forwarding
  const chunks = [];
  // The body is already parsed by Express as JSON if Content-Type is json.
  // For multipart/form-data with audio, we need raw handling.
  // Since Express already parsed JSON body, let's accept base64 audio instead.
  const { audio, engine, language, mimeType } = req.body;

  if (!audio) return res.status(400).json({ error: "audio (base64) is required" });

  const audioBuffer = Buffer.from(audio, "base64");

  if (engine === "whisper") {
    if (!OPENAI_KEY) return res.status(503).json({ error: "OpenAI API key not configured" });

    const lang = language === "hi" ? "hi" : "en";
    const boundary = "----GiniFormBoundary" + Date.now();
    const parts = [];

    // Build multipart form data manually
    parts.push(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.webm"\r\nContent-Type: ${mimeType || "audio/webm"}\r\n\r\n`,
    );
    const filePart = Buffer.from(parts[0]);
    parts.length = 0;

    const afterFile = Buffer.from(
      `\r\n--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\nwhisper-1` +
        `\r\n--${boundary}\r\nContent-Disposition: form-data; name="language"\r\n\r\n${lang}` +
        `\r\n--${boundary}\r\nContent-Disposition: form-data; name="prompt"\r\n\r\nMedical consultation in India. Terms: HbA1c, eGFR, creatinine, TSH, LDL, HDL, metformin, insulin, telmisartan, amlodipine, rosuvastatin, dapagliflozin, empagliflozin, thyronorm, dianorm, glimepiride, canagliflozin, proteinuria, nephropathy, retinopathy, CABG, dyslipidemia, hypothyroidism.` +
        `\r\n--${boundary}--\r\n`,
    );

    const body = Buffer.concat([filePart, audioBuffer, afterFile]);

    try {
      const resp = await fetch("https://api.openai.com/v1/audio/transcriptions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${OPENAI_KEY}`,
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
        },
        body,
      });

      if (!resp.ok) {
        const errText = await resp.text().catch(() => "");
        return serviceFailed(
          res,
          "Voice transcription",
          `Whisper ${resp.status}: ${errText.slice(0, 200)}`,
        );
      }

      const data = await resp.json();
      res.json({ text: data.text || "" });
    } catch (err) {
      serviceFailed(res, "Voice transcription", err);
    }
  } else {
    // Deepgram
    if (!DEEPGRAM_KEY) return res.status(503).json({ error: "Deepgram API key not configured" });

    const lang = language === "multi" ? "en" : language || "en";
    const keywords =
      "HbA1c:2,eGFR:2,creatinine:2,TSH:2,LDL:2,HDL:2,triglycerides:2,metformin:2,insulin:2,thyronorm:2,dianorm:1,glimepiride:1,telmisartan:1,amlodipine:1,rosuvastatin:1,atorvastatin:1,dapagliflozin:1,empagliflozin:1,sitagliptin:1,vildagliptin:1,proteinuria:1,nephropathy:1,retinopathy:1,neuropathy:1,CABG:1,dyslipidemia:1,hypothyroidism:1,ecosprin:1,concor:1,dytor:1,atchol:1,telma:1,amlong:1,cetanil:1,ciplar:1,lantus:1,tresiba:1,novorapid:1,humalog:1,jardiance:1,forxiga:1,shelcal:1,euthrox:1,glimy:1,mixtard:1";
    const kw = keywords
      .split(",")
      .map((k) => `keywords=${encodeURIComponent(k)}`)
      .join("&");
    const url = `https://api.deepgram.com/v1/listen?model=nova-2&language=${lang}&smart_format=true&punctuate=true&paragraphs=true&${kw}`;

    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Token ${DEEPGRAM_KEY}`,
          "Content-Type": mimeType || "audio/webm",
        },
        body: audioBuffer,
      });

      if (!resp.ok) {
        const errText = await resp.text().catch(() => "");
        return serviceFailed(
          res,
          "Voice transcription",
          `Deepgram ${resp.status}: ${errText.slice(0, 200)}`,
        );
      }

      const data = await resp.json();
      const text = data.results?.channels?.[0]?.alternatives?.[0]?.transcript || "";
      res.json({ text });
    } catch (err) {
      serviceFailed(res, "Voice transcription", err);
    }
  }
});

// ─── GET /api/ai/deepgram-stream-token ──────────────────────────────
// Returns a short-lived config for the frontend to open a Deepgram WebSocket.
// The actual WebSocket is proxied below via the HTTP server upgrade handler.
router.get("/ai/deepgram-key", (req, res) => {
  if (!DEEPGRAM_KEY) return res.status(503).json({ error: "Deepgram key not configured" });
  res.json({ key: DEEPGRAM_KEY });
});

// ─── POST /api/ai/clinical-intelligence ─────────────────────────────
// Proxy to Supabase Edge Function (keeps anon key on server)
router.post("/ai/clinical-intelligence", async (req, res) => {
  const SUPABASE_URL = process.env.SUPABASE_URL;
  const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY;
  if (!SUPABASE_URL || !SUPABASE_KEY)
    return res.status(503).json({ error: "Supabase not configured" });

  try {
    const resp = await fetch(`${SUPABASE_URL}/functions/v1/clinical-intelligence`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${SUPABASE_KEY}` },
      body: JSON.stringify(req.body),
    });
    const data = await resp.json();
    res.json(data);
  } catch (err) {
    serviceFailed(res, "Clinical intelligence", err);
  }
});

// ─── POST /api/ai/agent ──────────────────────────────────────────────
// Tool-using patient-facing agent ("Dr. Gini AI"). Runs the Anthropic
// `tools` loop server-side. DB-read tools execute here; UI tools
// (propose_log, open_doctor_chat) are emitted as `client_actions` for the
// RN app to act on. The turn rules live in services/agent/agentLoop.js, the
// prompt in services/agent/prompt.js. The server picks the model (MODELS.agent);
// installed apps still send `model`, which is ignored.

// ── Language detection ───────────────────────────────────────────────
// Returns 'english' | 'hindi' | 'punjabi' | null (null = Hinglish/mixed,
// let the model decide from the LANGUAGE RULE in the prompt).
const HINGLISH_RE =
  /\b(aap|kya|hai|hain|mera|meri|tera|teri|nahi|nahin|haan|abhi|karo|dena|lena|bata|chahiye|tha|thi|the|wala|wali|jao|aao|agar|toh|phir|bahut|thoda|aaj|kal|subah|raat|dawa|dawai|khana|pani|bolo|dekho|lelo|loge|doge)\b/i;
function detectLang(text) {
  if (!text || typeof text !== "string") return null;
  if (/[\u0A00-\u0A7F]/.test(text)) return "punjabi"; // Gurmukhi script
  if (/[\u0900-\u097F]/.test(text)) return "hindi"; // Devanagari script
  if (/[^\u0000-\u007F]/.test(text)) return null; // non-ASCII non-script -> mixed
  if (HINGLISH_RE.test(text)) return null; // romanized Hinglish
  return "english";
}

// Persist the user message + every model-produced block from this turn
// back to agent_conversations. No-ops on the legacy path (when convRow is
// null because the client sent `messages[]` instead of `message`+id).
// Returns the conversation id so the client can stash it.
async function persistTurnIfCheckpoint(poolRef, convRow, userBlock, turnBlocks) {
  if (!convRow || !userBlock) return null;
  try {
    const result = await appendTurn(poolRef, convRow, userBlock, turnBlocks);
    // UUID patients: appendTurn returns __nextConvId (base64-encoded state)
    // instead of writing to the DB. Return it so the client can round-trip it.
    if (result?.__nextConvId) return result.__nextConvId;
  } catch (e) {
    console.warn("[agent] persist turn failed:", e?.message || e);
  }
  return convRow.id;
}

router.post("/ai/agent", async (req, res) => {
  if (!aiConfigured())
    return res.status(503).json({ error: "Anthropic API key not configured on server" });

  // Two accepted body shapes:
  //   • New (preferred): { message, scribePatientId, conversationId?, model? }
  //     — server hydrates the persisted thread; client doesn't re-send history.
  //   • Legacy: { messages: [...], scribePatientId, model? } — full history
  //     from the client, no server-side persistence. Kept so older app
  //     builds keep working during rollout.
  const { messages, message, scribePatientId, conversationId, capabilities } = req.body || {};
  // What this app version can open from the chat (see toolbox.js): 0 nothing,
  // 1 booking sheets, pages and files, 2 also filled popups and the new screens.
  const canOpenApp = appLevelOf(capabilities);
  // Accept either a positive integer (hospital DB patient) or a UUID string
  // (app-only self-signup patient). For UUID patients the pool queries will
  // return empty results / errors per-tool; the agent responds as a general
  // health coach without patient-specific data until they're migrated.
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const pidNum = Number(scribePatientId);
  const isIntPid = Number.isInteger(pidNum) && pidNum > 0;
  const isUuidPid = typeof scribePatientId === "string" && UUID_RE.test(scribePatientId.trim());
  if (!isIntPid && !isUuidPid)
    return res.status(400).json({ error: "scribePatientId is required" });
  const pid = isIntPid ? pidNum : scribePatientId.trim();

  const usingCheckpoint = typeof message === "string" && message.trim().length > 0;
  if (!usingCheckpoint && (!Array.isArray(messages) || messages.length === 0))
    return res
      .status(400)
      .json({ error: "Either `message` (string) or `messages` (array) is required" });

  // Hard guard for pure acknowledgments. The model has repeatedly ignored
  // the prompt rule and re-explained vitals when the patient typed "ok" /
  // "okk great" / "thanks". Short-circuit those turns server-side so they
  // never reach Anthropic. Matches messages that are only acknowledgment
  // tokens (with optional punctuation/emoji). If the patient also wrote a
  // question — anything with "?", or a longer message — this falls through.
  // yes/no/sure/yep/yup/yeah are intentionally excluded — they are valid
  // confirmations in response to an agent question ("Would you like to log?")
  // and must reach the agent to trigger propose_log or similar actions.
  const ACK_PATTERN =
    /^(?:ok(?:ay|k+)?|k|kk|thanks?|thx|ty|tysm|thank\s*you|great|cool|nice|got\s*it|alright|hmm+|done|noted|👍|🙏|❤️|🙌|😊|😀)(?:[\s,.!👍🙏❤️🙌😊😀]*(?:ok(?:ay|k+)?|k|kk|thanks?|thx|ty|tysm|thank\s*you|great|cool|nice|got\s*it|alright|hmm+|done|noted|👍|🙏|❤️|🙌|😊|😀))*[\s.!👍🙏❤️🙌😊😀]*$/i;
  let loadedConversation = null;
  if (usingCheckpoint) {
    const trimmed = message.trim();
    if (
      trimmed.length > 0 &&
      trimmed.length <= 40 &&
      !trimmed.includes("?") &&
      ACK_PATTERN.test(trimmed)
    ) {
      loadedConversation = await getOrCreateConversation(pool, pid, conversationId || null);
      // "ok" after "Shall I open the booking?" is an answer, so the model gets it.
      if (!lastReplyText(loadedConversation).includes("?")) {
        const ackReplies = [
          "Anytime — ping me whenever you need.",
          "Glad to help. Let me know if anything else comes up.",
          "Sounds good — I'm here if you need anything.",
          "Got it. I'm here whenever you need me.",
        ];
        const ackText = ackReplies[Math.floor(Math.random() * ackReplies.length)];
        const convId = await persistTurnIfCheckpoint(
          pool,
          loadedConversation,
          { role: "user", content: trimmed },
          [{ role: "assistant", content: [{ type: "text", text: ackText }] }],
        );
        return res.json({
          text: ackText,
          structured: structuredReply({ message: ackText }),
          client_actions: [],
          tool_log: [{ tool: "(ack_short_circuit)", input: { msg: trimmed }, ok: true }],
          conversationId: convId,
        });
      }
    }
  }

  // Hydrate the thread (or create one) when using the checkpoint path.
  let convRow = null;
  let conversation;
  let latestUserBlock = null;
  if (usingCheckpoint) {
    convRow =
      loadedConversation || (await getOrCreateConversation(pool, pid, conversationId || null));
    latestUserBlock = { role: "user", content: message.trim() };
    const compressedTail = await compressMessagesImages([latestUserBlock]);
    latestUserBlock = compressedTail[0];
    conversation = buildOutgoingMessages(convRow, latestUserBlock);
  } else {
    const compressed = await compressMessagesImages(messages);
    conversation = withTurnContext(compressed);
  }

  const ctx = { pool, scribePatientId: pid, appLevel: canOpenApp };

  // Detect the language of the latest user message and tag it in the message
  // itself so the model's LANGUAGE RULE has a clear signal to act on.
  const latestMsgText = (() => {
    if (latestUserBlock) {
      const c = latestUserBlock.content;
      if (typeof c === "string") return c;
      if (Array.isArray(c))
        return c
          .filter((b) => b?.type === "text")
          .map((b) => b.text || "")
          .join(" ");
    }
    const lastUser = [...(conversation || [])].reverse().find((m) => m.role === "user");
    if (!lastUser) return "";
    const c = lastUser.content;
    if (typeof c === "string") return c;
    if (Array.isArray(c))
      return c
        .filter((b) => b?.type === "text")
        .map((b) => b.text || "")
        .join(" ");
    return "";
  })();
  const detectedLang = detectLang(latestMsgText);
  // Inject a compact language tag at the front of the latest user message.
  // The tag is stripped from display — it just gives the model a reliable
  // signal to enforce the existing LANGUAGE RULE in the system prompt.
  if (detectedLang && latestUserBlock) {
    const tag = `[lang:${detectedLang}] `;
    const c = latestUserBlock.content;
    if (typeof c === "string") {
      latestUserBlock = { ...latestUserBlock, content: tag + c };
    } else if (Array.isArray(c)) {
      latestUserBlock = {
        ...latestUserBlock,
        content: c.map((b, i) =>
          i === 0 && b?.type === "text" ? { ...b, text: tag + (b.text || "") } : b,
        ),
      };
    }
    // Rebuild conversation with the tagged block as the last user turn.
    if (usingCheckpoint) {
      conversation = buildOutgoingMessages(convRow, latestUserBlock);
    }
  }

  try {
    const fallback = refusalFallback(MODELS.agent);
    const reply = await runAgentLoop({
      messages: conversation,
      userText: latestMsgText,
      call: (turnMessages) =>
        callAnthropic(
          "gini_agent",
          {
            model: MODELS.agent,
            max_tokens: AGENT_MAX_TOKENS,
            output_config: { effort: AGENT_EFFORT },
            system: cachedSystem(agentPrompt(canOpenApp)),
            tools: agentToolsFor(canOpenApp),
            messages: turnMessages,
            ...fallback.body,
          },
          { headers: fallback.headers },
        ),
      runTool: (name, input, turnMessages) => runAgentTool(name, input, ctx, turnMessages),
    });
    const convId = await persistTurnIfCheckpoint(pool, convRow, latestUserBlock, reply.turnBlocks);
    res.json({
      text: reply.text,
      structured: reply.structured,
      client_actions: reply.clientActions,
      tool_log: reply.toolLog,
      conversationId: convId,
    });
  } catch (err) {
    if (!err.status) return handleError(res, err, "AI assistant");
    console.error("AI agent error:", err);
    res
      .status(err.status >= 500 ? 503 : clientStatus(err))
      .json({ error: `${err.message}. Please try again in a moment.` });
  }
});

// ─── POST /api/ai/bulk-log ───────────────────────────────────────────
// Persists the rows the patient ticked in the multi-log sheet. Optionally
// links them to a previously-uploaded `documents` row via `document_id` so
// the file appears under Records.
//
// Body: {
//   scribePatientId: number,
//   document_id?: number,
//   kind: 'food' | 'lab_report' | 'prescription',
//   items: Array<row>     // row shape varies by kind — see below
// }
router.post("/ai/bulk-log", async (req, res) => {
  const { scribePatientId, document_id, kind, items, log_date } = req.body || {};
  const UUID_BULK_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const pidNum = Number(scribePatientId);
  const isIntPid = Number.isInteger(pidNum) && pidNum > 0;
  const isUuidPid =
    typeof scribePatientId === "string" && UUID_BULK_RE.test(scribePatientId.trim());
  if (!isIntPid && !isUuidPid)
    return res.status(400).json({ error: "scribePatientId is required" });
  const pid = isIntPid ? pidNum : scribePatientId.trim();
  if (!Array.isArray(items) || items.length === 0)
    return res.status(400).json({ error: "items[] is required" });
  if (!["food", "lab_report", "prescription"].includes(kind))
    return res.status(400).json({ error: "kind must be food | lab_report | prescription" });

  const docId = Number.isInteger(document_id) && document_id > 0 ? document_id : null;
  const today = new Date().toISOString().slice(0, 10);
  // log_date is an optional ISO YYYY-MM-DD from the MultiLogSheet date strip.
  // Validated strictly so arbitrary strings never reach SQL date params.
  const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const logDate = typeof log_date === "string" && ISO_DATE_RE.test(log_date) ? log_date : today;
  let written = 0;
  const errors = [];

  // For UUID patients route writes to Supabase app DB instead of pool.
  const { getGenieDb: getBulkGenieDb } = await import("../services/genieImport.js");
  const appDb = isUuidPid ? getBulkGenieDb() : null;

  const insertRow = async (table, row) => {
    if (appDb) {
      const { error } = await appDb.from(table).insert(row);
      if (error) throw new Error(error.message);
    } else {
      const keys = Object.keys(row);
      const vals = keys.map((_, i) => `$${i + 1}`).join(", ");
      const cols = keys.join(", ");
      await pool.query(`INSERT INTO ${table} (${cols}) VALUES (${vals})`, Object.values(row));
    }
  };

  try {
    if (kind === "lab_report") {
      for (const r of items) {
        if (!r?.test_name || r.result === undefined || r.result === null || r.result === "")
          continue;
        const numeric = Number(String(r.result).replace(/[^\d.\-]/g, ""));
        const numericVal = Number.isFinite(numeric) ? numeric : null;
        const canonical = (r.canonical_name || r.test_name || "")
          .toString()
          .trim()
          .toLowerCase()
          .replace(/\s+/g, "_");
        const testDate = r.test_date || logDate || today;
        try {
          await insertRow("lab_results", {
            patient_id: pid,
            test_date: testDate,
            test_name: String(r.test_name).slice(0, 200),
            canonical_name: canonical.slice(0, 100),
            result: numericVal,
            result_text: String(r.result).slice(0, 200),
            unit: r.unit ? String(r.unit).slice(0, 50) : null,
            ref_range: r.ref_range ? String(r.ref_range).slice(0, 100) : null,
            flag: r.flag ? String(r.flag).slice(0, 20) : null,
            panel_name: r.panel_name ? String(r.panel_name).slice(0, 100) : null,
            source: "manual",
            ...(docId ? { document_id: docId } : {}),
          });
          written++;
        } catch (e) {
          errors.push({ row: r.test_name, error: e.message });
        }
      }
    } else if (kind === "prescription") {
      for (const r of items) {
        if (!r?.name) continue;
        try {
          const { name: cleanName, form: detectedForm } = stripFormPrefix(r.name);
          const storedName = cleanName || r.name;
          await insertRow("medications", {
            patient_id: pid,
            ...(docId ? { document_id: docId } : {}),
            name: storedName.slice(0, 200),
            pharmacy_match: storedName.toUpperCase().slice(0, 200),
            dose: r.dose ? String(r.dose).slice(0, 100) : null,
            frequency: r.frequency ? String(r.frequency).slice(0, 100) : null,
            timing: r.timing ? String(r.timing).slice(0, 100) : null,
            route: r.route ? String(r.route).slice(0, 50) : "Oral",
            form: detectedForm || null,
            is_new: false,
            is_active: true,
            source: "patient_upload",
            started_date: logDate,
          });
          written++;
        } catch (e) {
          errors.push({ row: r.name, error: e.message });
        }
      }
    } else {
      // food
      for (const r of items) {
        if (!r?.name) continue;
        const hour = new Date().getHours();
        const defaultMeal =
          hour < 11 ? "breakfast" : hour < 15 ? "lunch" : hour < 18 ? "snack" : "dinner";
        try {
          await insertRow("patient_meal_log", {
            patient_id: pid,
            meal_type: String(r.meal_type || defaultMeal).slice(0, 30),
            description: String(r.name).slice(0, 200),
            calories: r.kcal != null ? Number(r.kcal) : null,
            protein_g: r.protein_g != null ? Number(r.protein_g) : null,
            carbs_g: r.carbs_g != null ? Number(r.carbs_g) : null,
            fat_g: r.fat_g != null ? Number(r.fat_g) : null,
            log_date: logDate,
          });
          written++;
        } catch (e) {
          errors.push({ row: r.name, error: e.message });
        }
      }
    }

    return res.json({ ok: true, written, errors });
  } catch (err) {
    return handleError(res, err, "AI bulk log");
  }
});

export default router;

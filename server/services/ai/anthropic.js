const API_URL = "https://api.anthropic.com/v1/messages";
const API_VERSION = "2023-06-01";
const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504, 529]);

export const MODELS = {
  sonnet: process.env.AI_MODEL_SONNET || "claude-sonnet-5-5",
  haiku: process.env.AI_MODEL_HAIKU || "claude-haiku-5-5",
  opus: process.env.AI_MODEL_OPUS || "claude-opus-5-5",
  // Ask Gini in the patient app: it picks between ~25 tools on every message.
  agent: process.env.AI_MODEL_AGENT || "claude-sonnet-5-6",
};

const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const FALLBACK_MODELS = new Set(["claude-sonnet-5-5", "claude-sonnet-5-6"]);

// Medical questions can trip a safety check by mistake; these models can hand
// such a request to another model inside the same call.
export const refusalFallback = (model) =>
  FALLBACK_MODELS.has(model)
    ? { body: { fallbacks: "default" }, headers: { "anthropic-beta": FALLBACK_BETA } }
    : { body: {}, headers: {} };

const THINKING_OFF = {
  "claude-sonnet-5-5": { type: "between_tools" },
  "claude-haiku-5-5": { type: "disabled" },
};

export const thinkingOff = (model) =>
  THINKING_OFF[model] ? { thinking: THINKING_OFF[model] } : {};

export const aiConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY);

export const cachedSystem = (text) => [
  { type: "text", text, cache_control: { type: "ephemeral" } },
];

export function anthropicHeaders() {
  return {
    "Content-Type": "application/json",
    "x-api-key": process.env.ANTHROPIC_API_KEY,
    "anthropic-version": API_VERSION,
  };
}

export function logAiUsage(feature, message) {
  const u = message?.usage;
  if (!u) return;
  console.log(
    `[ai usage] feature=${feature} model=${message.model || "unknown"} ` +
      `in=${u.input_tokens || 0} out=${u.output_tokens || 0} ` +
      `cache_write=${u.cache_creation_input_tokens || 0} ` +
      `cache_read=${u.cache_read_input_tokens || 0} stop=${message.stop_reason || ""}`,
  );
}

export const clientStatus = (err) => {
  if (!err?.status) return 500;
  if (err.status === 401 || err.status === 403) return 502;
  return err.status;
};

function aiError(message, { status = null, retryable = false } = {}) {
  return Object.assign(new Error(message), { status, retryable });
}

export async function callAnthropic(feature, body, { signal, headers } = {}) {
  if (!aiConfigured()) throw aiError("ANTHROPIC_API_KEY not configured on server");

  const resp = await fetch(API_URL, {
    method: "POST",
    headers: { ...anthropicHeaders(), ...headers },
    body: JSON.stringify({ ...thinkingOff(body.model), ...body }),
    signal,
  });

  if (!resp.ok) {
    const detail = await resp.text().catch(() => "");
    const isHtml = detail.trim().startsWith("<");
    throw aiError(
      isHtml
        ? `Anthropic service temporarily unavailable (${resp.status})`
        : `Anthropic ${resp.status}: ${detail.slice(0, 200)}`,
      { status: resp.status, retryable: RETRYABLE_STATUS.has(resp.status) },
    );
  }

  const message = await resp.json();
  logAiUsage(feature, message);
  return message;
}

export function textOf(message) {
  if (message?.stop_reason === "refusal") {
    throw aiError("The AI declined to read this", { status: 422 });
  }
  return (message?.content || [])
    .filter((block) => block.type === "text")
    .map((block) => block.text || "")
    .join("");
}

export const withoutThinking = (blocks) =>
  (blocks || []).filter((b) => !["thinking", "redacted_thinking", "fallback"].includes(b?.type));

const seconds = (key, label, value, min, max, help) => ({
  key,
  label,
  type: "number",
  unit: "seconds",
  default: value,
  min,
  max,
  help,
});
const count = (key, label, unit, value, min, max, help) => ({
  key,
  label,
  type: "number",
  unit,
  default: value,
  min,
  max,
  help,
});
const toggle = (key, label, value, help) => ({ key, label, type: "boolean", default: value, help });

export const SETTINGS = Object.freeze(
  [
    {
      group: "Scribe",
      items: [
        seconds("pollSeconds", "Check Scribe for changes every", 60, 10, 120, ""),
        seconds("scribeTimeoutSeconds", "Wait for an answer from Scribe", 20, 5, 120, ""),
        seconds("resendMinSeconds", "First retry of an unsent result after", 2, 1, 60, ""),
        seconds("resendMaxSeconds", "Longest wait between retries", 300, 10, 3600, ""),
      ],
    },
    {
      group: "COM ports",
      items: [
        seconds("portOpenSeconds", "Wait for a port to open", 20, 5, 120, ""),
        seconds("reconnectMinSeconds", "First retry of a closed port after", 5, 1, 60, ""),
        seconds("reconnectMaxSeconds", "Longest wait between port retries", 60, 5, 600, ""),
        seconds("finishSeconds", "Let a message finish before stopping", 30, 1, 120, ""),
      ],
    },
    {
      group: "Read only mode",
      items: [
        seconds("tapIdleSeconds", "Drop a half message after silence of", 120, 30, 600, ""),
        seconds("noiseLogSeconds", "Log unreadable bytes at most every", 60, 10, 3600, ""),
      ],
    },
    {
      group: "Full mode",
      items: [
        seconds("orderTimeoutSeconds", "Wait for Scribe to send the tests", 5, 1, 30, "Host query"),
        seconds("replyMarginSeconds", "Answer the analyzer early by", 2, 1, 10, "Safety margin"),
        toggle("dtr", "Switch on the DTR line", true, "Always off in Read only"),
        toggle("rts", "Switch on the RTS line", true, "Always off in Read only"),
        seconds("ackSeconds", "Wait for the analyzer's reply", 15, 5, 60, "ASTM standard: 15"),
        seconds("busyRetrySeconds", "Try again when it is busy after", 10, 1, 60, "ASTM: 10"),
        seconds("receiveSeconds", "Wait for the next frame", 30, 10, 120, "ASTM standard: 30"),
        count("frameRetries", "Send a refused frame again", "times", 6, 1, 10, "ASTM standard: 6"),
      ],
    },
    {
      group: "Files on this PC",
      items: [
        count("deadDays", "Keep results refused by Scribe", "days", 30, 1, 365, ""),
        count("logMegabytes", "Start a new log file at", "MB", 5, 1, 100, ""),
        count("logFiles", "Keep old log files", "files", 5, 1, 50, ""),
      ],
    },
  ].map(Object.freeze),
);

const ALL = SETTINGS.flatMap(({ items }) => items);
const PAIRS = [
  ["resendMinSeconds", "resendMaxSeconds"],
  ["reconnectMinSeconds", "reconnectMaxSeconds"],
];

export const DEFAULTS = Object.freeze(Object.fromEntries(ALL.map((s) => [s.key, s.default])));

function problemWith(setting, value) {
  if (setting.type === "boolean") {
    return typeof value === "boolean" ? null : `"${setting.label}" must be on or off`;
  }
  if (Number.isInteger(value) && value >= setting.min && value <= setting.max) return null;
  return `"${setting.label}" must be a whole number from ${setting.min} to ${setting.max}`;
}

export function readSettings(raw = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("settings must be a list of names and values");
  }
  for (const key of Object.keys(raw)) {
    if (!Object.hasOwn(DEFAULTS, key)) throw new Error(`There is no setting named ${key}`);
  }
  const settings = { ...DEFAULTS, ...raw };
  for (const setting of ALL) {
    const problem = problemWith(setting, settings[setting.key]);
    if (problem) throw new Error(problem);
  }
  for (const [low, high] of PAIRS) {
    if (settings[low] > settings[high]) {
      const label = (key) => ALL.find((s) => s.key === key).label;
      throw new Error(`"${label(low)}" cannot be more than "${label(high)}"`);
    }
  }
  return settings;
}

export function bridgeOptions(s) {
  const ms = (value) => value * 1000;
  return {
    pollMs: ms(s.pollSeconds),
    orderTimeoutMs: ms(s.orderTimeoutSeconds),
    outboxOptions: {
      minDelayMs: ms(s.resendMinSeconds),
      maxDelayMs: ms(s.resendMaxSeconds),
      deadDays: s.deadDays,
    },
    lineOptions: {
      minRetryMs: ms(s.reconnectMinSeconds),
      maxRetryMs: ms(s.reconnectMaxSeconds),
      finishWaitMs: ms(s.finishSeconds),
      replyMarginMs: ms(s.replyMarginSeconds),
      noiseLogEveryMs: ms(s.noiseLogSeconds),
      tapIdleMs: ms(s.tapIdleSeconds),
      serial: { openTimeoutMs: ms(s.portOpenSeconds), dtr: s.dtr, rts: s.rts },
      protocol: {
        maxRetries: s.frameRetries,
        timers: {
          noResponseMs: ms(s.ackSeconds),
          busyRetryMs: ms(s.busyRetrySeconds),
          receiveTimeoutMs: ms(s.receiveSeconds),
        },
      },
    },
  };
}

export const logOptions = (s) => ({ maxBytes: s.logMegabytes * 1024 * 1024, keep: s.logFiles });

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
      about: "How this PC talks to Scribe over the internet.",
      items: [
        seconds(
          "pollSeconds",
          "Check Scribe for changes every",
          60,
          10,
          120,
          "How often this PC picks up changes made in Scribe and reports that it is online. A lower number brings changes over sooner.",
        ),
        seconds(
          "scribeTimeoutSeconds",
          "Wait for an answer from Scribe",
          20,
          5,
          120,
          "How long to wait for Scribe before trying again. Raise it if the internet here is slow.",
        ),
        seconds(
          "resendMinSeconds",
          "First retry of an unsent result after",
          2,
          1,
          60,
          "If a result could not be sent, the first retry happens after this time. Nothing is lost: the result stays on this PC until Scribe has it.",
        ),
        seconds(
          "resendMaxSeconds",
          "Longest wait between retries",
          300,
          10,
          3600,
          "Each retry waits longer than the last, up to this limit. Lower it to catch up sooner after a long internet break.",
        ),
      ],
    },
    {
      group: "COM ports",
      about: "How the app opens and reopens the cables' ports.",
      items: [
        seconds(
          "portOpenSeconds",
          "Wait for a port to open",
          20,
          5,
          120,
          "How long Windows gets to open a COM port. Raise it only if the log says a port did not open in time.",
        ),
        seconds(
          "reconnectMinSeconds",
          "First retry of a closed port after",
          5,
          1,
          60,
          "If an adapter is unplugged or a port closes, the first try to open it again happens after this time.",
        ),
        seconds(
          "reconnectMaxSeconds",
          "Longest wait between port retries",
          60,
          5,
          600,
          "Each try waits longer than the last, up to this limit.",
        ),
        seconds(
          "finishSeconds",
          "Let a message finish before stopping",
          30,
          1,
          120,
          "When you press Stop or change an analyzer, a result that is still arriving gets this long to finish.",
        ),
      ],
    },
    {
      group: "Listen only mode",
      about: "Used only while the app is in Listen only mode.",
      items: [
        seconds(
          "tapIdleSeconds",
          "Drop a half message after silence of",
          120,
          30,
          600,
          "If an analyzer goes silent in the middle of a result, the half result is dropped after this time and kept for Scribe to show as unreadable.",
        ),
        seconds(
          "noiseLogSeconds",
          "Log unreadable bytes at most every",
          60,
          10,
          3600,
          "Unreadable bytes usually mean the wrong speed or parity. This stops them from filling the log.",
        ),
      ],
    },
    {
      group: "Live mode",
      about: "Used in Live mode. These have no effect in Listen only.",
      items: [
        seconds(
          "orderTimeoutSeconds",
          "Wait for Scribe to send the tests",
          5,
          1,
          30,
          "Used in Host query only. When an analyzer asks which tests to run, this is how long Scribe gets to answer.",
        ),
        seconds(
          "replyMarginSeconds",
          "Answer the analyzer early by",
          2,
          1,
          10,
          "A safety margin, so that the analyzer gets its answer before it stops waiting.",
        ),
        toggle(
          "padTubeNumber",
          "Fill the tube number with spaces",
          true,
          "Used when a printed order is sent to a cobas c 311. The analyzer writes tube numbers filled with spaces to 22 places, and orders are sent the same way. Turn it off only if the analyzer does not find the order for a tube.",
        ),
        toggle(
          "dtr",
          "Switch on the DTR line",
          true,
          "A signal wire that some analyzers need before they send. Always off in Listen only. Turn it off only if the vendor engineer asks.",
        ),
        toggle(
          "rts",
          "Switch on the RTS line",
          true,
          "A signal wire that some analyzers need before they send. Always off in Listen only. Turn it off only if the vendor engineer asks.",
        ),
        seconds(
          "ackSeconds",
          "Wait for the analyzer's reply",
          15,
          5,
          60,
          "How long to wait for the analyzer to answer. The ASTM standard is 15. Change it only if the vendor engineer asks.",
        ),
        seconds(
          "busyRetrySeconds",
          "Try again when it is busy after",
          10,
          1,
          60,
          "If the analyzer says it is busy, the next try happens after this time. The ASTM standard is at least 10.",
        ),
        seconds(
          "receiveSeconds",
          "Wait for the next frame",
          30,
          10,
          120,
          "How long to wait for the next part of a message. The ASTM standard is 30. Change it only if the vendor engineer asks.",
        ),
        count(
          "frameRetries",
          "Send a refused frame again",
          "times",
          6,
          1,
          10,
          "How many times a part that the analyzer refused is sent again. The ASTM standard is 6.",
        ),
      ],
    },
    {
      group: "Files on this PC",
      about: "How long results and logs are kept on this PC.",
      items: [
        count(
          "deadDays",
          "Keep results refused by Scribe",
          "days",
          90,
          1,
          365,
          "Results that Scribe refused are kept on this PC for this long so that they can be checked, then deleted.",
        ),
        count(
          "logMegabytes",
          "Start a new log file at",
          "MB",
          5,
          1,
          100,
          "When the log reaches this size, a new file is started.",
        ),
        count(
          "logFiles",
          "Keep old log files",
          "files",
          5,
          1,
          50,
          "How many older log files are kept. Raise it to look further back when finding a problem.",
        ),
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
      padTubeNumber: s.padTubeNumber,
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

import { createHash } from "node:crypto";

const CODE_PATTERN = /^[A-Za-z0-9._#%&()?/+*-]{1,30}$/;
const NO_ID = "UNREAD";
const MAX_RESULTS = 200;
const MAX_WARNINGS = 40;
const MAX_RAW_LINES = 400;
const MAX_RAW_LINE = 500;
const RESULT_LINE = /^\d?R\|/;

const short = (value, max) => {
  const text = String(value ?? "").trim();
  return text ? text.slice(0, max) : null;
};

const keyOf = (prefix, body) =>
  `${prefix}-${createHash("sha256").update(JSON.stringify(body)).digest("hex")}`;

const resultOf = (result) => ({
  code: result.code,
  value: result.value ?? null,
  numeric: result.numeric ?? null,
  comparator: result.comparator ?? null,
  qualitative: Number.isInteger(result.qualitative) ? result.qualitative : null,
  unit: short(result.unit, 20),
  flag: short(result.flag, 4),
  rerun: Boolean(result.rerun),
  alarms: (result.alarms ?? []).slice(0, 20).map((alarm) => alarm.slice(0, 40)),
  startedAt: result.startedAt ?? null,
  completedAt: result.completedAt ?? null,
});

const chunks = (list, size) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) =>
    list.slice(i * size, i * size + size),
  );

export function payloadsFor(analyzerId, sample, { listenOnly }) {
  const usable = sample.results.filter((result) => CODE_PATTERN.test(result.code));
  const unusable = sample.results.filter((result) => !CODE_PATTERN.test(result.code));
  const warnings = [
    ...unusable.map((result) =>
      short(`Value ${result.value ?? "—"} came with an unreadable test code "${result.code}"`, 80),
    ),
    ...(sample.warnings ?? []).map((w) => short(w, 80)),
  ]
    .filter(Boolean)
    .slice(0, MAX_WARNINGS);
  if (!usable.length) return { payloads: [], unusable: unusable.length, warnings };
  const parts = chunks(usable, MAX_RESULTS);
  const payloads = parts.map((part, index) => {
    const body = {
      analyzerId,
      listenOnly,
      sample: {
        sampleId: short(sample.sampleId, 40) ?? NO_ID,
        qc: Boolean(sample.qc),
        reportedAt: sample.reportedAt ?? null,
        barcodeError: Boolean(sample.generatedId),
        warnings: index === 0 ? warnings : [],
        results: part.map(resultOf),
      },
    };
    return { idempotencyKey: keyOf("gb", body), ...body };
  });
  return { payloads, unusable: unusable.length, warnings };
}

export function payloadFor(analyzerId, sample, options) {
  const { payloads, unusable } = payloadsFor(analyzerId, sample, options);
  return { payload: payloads[0] ?? null, unusable };
}

export const holdsResults = (records) =>
  Array.isArray(records) && records.some((record) => RESULT_LINE.test(String(record)));

export function unreadablePayload(analyzerId, records, reason, { listenOnly }) {
  const lines = (records ?? [])
    .slice(0, MAX_RAW_LINES)
    .map((record) => String(record).slice(0, MAX_RAW_LINE));
  const body = {
    analyzerId,
    listenOnly,
    unreadable: {
      reason: short(reason, 200) ?? "The message could not be read",
      lines,
      receivedAt: new Date().toISOString(),
    },
  };
  return { idempotencyKey: keyOf("gu", { analyzerId, lines }), ...body };
}

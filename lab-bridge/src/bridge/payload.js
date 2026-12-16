import { createHash } from "node:crypto";

const CODE_PATTERN = /^[A-Za-z0-9._#%&()?/+*-]{1,30}$/;
const NO_ID = "UNREAD";
const MAX_RESULTS = 200;

const short = (value, max) => {
  const text = String(value ?? "").trim();
  return text ? text.slice(0, max) : null;
};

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

export function payloadFor(analyzerId, sample, { listenOnly }) {
  const usable = sample.results.filter((result) => CODE_PATTERN.test(result.code));
  const unusable = sample.results.length - usable.length;
  if (!usable.length || usable.length > MAX_RESULTS) return { payload: null, unusable };
  const warnings = (sample.warnings ?? []).map((w) => short(w, 80)).filter(Boolean);
  const body = {
    analyzerId,
    listenOnly,
    sample: {
      sampleId: short(sample.sampleId, 40) ?? NO_ID,
      qc: Boolean(sample.qc),
      reportedAt: sample.reportedAt ?? null,
      barcodeError: Boolean(sample.generatedId),
      warnings: warnings.slice(0, 40),
      results: usable.map(resultOf),
    },
  };
  const hash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  return { payload: { idempotencyKey: `gb-${hash}`, ...body }, unusable };
}

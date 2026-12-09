export const DIAGNOSIS_TEXT_MAX = 5000;
export const DIAGNOSIS_LINE_MAX = 500;
export const DIAGNOSIS_TEXT_STALE = "diagnosis_text_stale";

const LIST_MARKER = /^(?:[-*•▪‣]+|\d{1,2}[.)])\s+/;

export const diagnosisKey = (label) =>
  String(label || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+]+/gu, " ")
    .trim();

export function diagnosisLines(body) {
  const seen = new Set();
  const lines = [];
  for (const raw of String(body || "").split("\n")) {
    const label = raw.trim().replace(LIST_MARKER, "").trim();
    const key = diagnosisKey(label);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    lines.push({ key, label });
  }
  return lines;
}

export const isListedDiagnosis = (diagnosis) => !/absent/i.test(diagnosis.status || "");

export function textFromDiagnoses(diagnoses = []) {
  return diagnosisLines(
    diagnoses
      .filter(isListedDiagnosis)
      .map((d) =>
        String(d.label || d.name || "")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .join("\n"),
  )
    .map((line) => line.label)
    .join("\n");
}

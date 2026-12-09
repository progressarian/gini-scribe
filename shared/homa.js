const numberOf = (v) => {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const n = Number(String(v).trim());
  return Number.isFinite(n) && n > 0 ? n : null;
};

const round2 = (n) => String(Math.round(n * 100) / 100);

export function homaIr(insulin, fbg) {
  const i = numberOf(insulin);
  const g = numberOf(fbg);
  return i && g ? round2((i * g) / 405) : null;
}

export function homaBeta(insulin, fbg) {
  const i = numberOf(insulin);
  const g = numberOf(fbg);
  return i && g && g > 63 ? round2((360 * i) / (g - 63)) : null;
}

export const HOMA_INPUTS = { insulin: "insulin", fbg: "fpg" };

export const HOMA_FORMULAS = {
  homa_ir: homaIr,
  homa_b: homaBeta,
};

export function homaFor(key, valueOf) {
  const formula = HOMA_FORMULAS[key];
  return formula ? formula(valueOf(HOMA_INPUTS.insulin), valueOf(HOMA_INPUTS.fbg)) : null;
}

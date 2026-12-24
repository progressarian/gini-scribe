export const GOVT_ID_TYPES = ["Passport", "Driver's License", "Voter ID", "PAN Card"];

export const REGISTRATION_FILE_KINDS = {
  id_proof: { docType: "id_proof", title: "ID proof", column: "id_doc_id" },
  scheme_card: { docType: "scheme_card", title: "Category card", column: "scheme_card_doc_id" },
};

export const aadhaarDigits = (v) => String(v ?? "").replace(/\D/g, "");

export const formatAadhaar = (v) =>
  aadhaarDigits(v)
    .slice(0, 12)
    .replace(/(\d{4})(?=\d)/g, "$1 ");

export const isValidAadhaar = (v) => aadhaarDigits(v).length === 12;

const filled = (v) => String(v ?? "").trim() !== "";

export const AADHAAR_HINT = "Enter the 12-digit Aadhaar number.";

const CARD_ALWAYS = ["cghs"];

export const schemeNeedsCard = (code, parentCode, requiresRef) =>
  Boolean(code) &&
  (Boolean(requiresRef) || CARD_ALWAYS.includes(code) || CARD_ALWAYS.includes(parentCode));

const compact = (v) =>
  String(v ?? "")
    .toUpperCase()
    .replace(/[\s-]/g, "");

const GOVT_ID_RULES = {
  Passport: {
    test: (v) => /^[A-Z0-9]{6,12}$/.test(compact(v)),
    hint: "Enter the passport number (6–12 letters and digits).",
  },
  "Driver's License": {
    test: (v) => /^[A-Z]{2}[A-Z0-9]{8,14}$/.test(compact(v)),
    hint: "Enter the licence number, e.g. PB10 20190012345.",
  },
  "Voter ID": {
    test: (v) => /^[A-Z]{3}[0-9]{7}$/.test(compact(v)),
    hint: "Enter the 10-character Voter ID, e.g. ABC1234567.",
  },
  "PAN Card": {
    test: (v) => /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(compact(v)),
    hint: "Enter the 10-character PAN, e.g. ABCDE1234F.",
  },
};

export const CARD_HINT = "Enter the card number (4–30 letters, digits, / or -).";

export const isValidCardNumber = (v) => /^[A-Za-z0-9/ -]{4,30}$/.test(String(v ?? "").trim());

export const govtIdHint = (type) => GOVT_ID_RULES[type]?.hint || "Enter the ID number.";

export const isValidGovtId = (type, v) => Boolean(GOVT_ID_RULES[type]?.test(v));

export const cleanGovtId = (v) =>
  String(v ?? "")
    .trim()
    .toUpperCase();

export function identityProblems(p, { requiresCard = false, useOtherId = false } = {}) {
  const problems = {};
  if (filled(p.scheme_code)) {
    if (requiresCard && !filled(p.scheme_ref)) problems.scheme_ref = "Enter the card number.";
    else if (requiresCard && !isValidCardNumber(p.scheme_ref)) problems.scheme_ref = CARD_HINT;
    if (filled(p.aadhaar) && !isValidAadhaar(p.aadhaar)) problems.aadhaar = AADHAAR_HINT;
    return problems;
  }
  if (useOtherId || (!filled(p.aadhaar) && filled(p.govt_id))) {
    if (!GOVT_ID_TYPES.includes(p.govt_id_type)) problems.govt_id_type = "Choose the ID type.";
    if (!filled(p.govt_id)) problems.govt_id = "Enter the ID number.";
    else if (GOVT_ID_TYPES.includes(p.govt_id_type) && !isValidGovtId(p.govt_id_type, p.govt_id))
      problems.govt_id = govtIdHint(p.govt_id_type);
    return problems;
  }
  if (filled(p.aadhaar) && !isValidAadhaar(p.aadhaar)) problems.aadhaar = AADHAAR_HINT;
  return problems;
}

export function identityEditProblems(p, current, options = {}) {
  const problems = identityProblems(p, options);
  if ((p.scheme_code || "") === (current.scheme_code || "") && !filled(p.scheme_ref)) {
    delete problems.scheme_ref;
  }
  if (current.govt_id && !filled(p.govt_id) && p.govt_id_type === current.govt_id_type) {
    delete problems.govt_id;
    delete problems.govt_id_type;
  }
  return problems;
}

export const hasIdNumber = (p) => filled(p?.aadhaar) || filled(p?.govt_id);

export const ageFromDob = (dob) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dob || ""))) return "";
  const b = new Date(`${dob}T00:00:00`);
  if (Number.isNaN(b.getTime())) return "";
  const now = new Date();
  let age = now.getFullYear() - b.getFullYear();
  const m = now.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age -= 1;
  return age >= 0 && age <= 120 ? String(age) : "";
};

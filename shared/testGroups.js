const PACKAGE = {
  parts: [
    { label: "ABI", pattern: /\b(abi|ankle brachial index)\b/g },
    { label: "VPT", pattern: /\b(vpt|vibration perception threshold)\b/g },
    { label: "Fundus", pattern: /\b(fundus|fundoscopy|funduscopy)\b/g },
  ],
  filler:
    /\b(and|with|tests?|package|examination|exam|photography|photo|imaging|screening|doppler)\b/g,
};

const PROFILES = [
  {
    label: "Lipid Profile",
    named: /^(fasting )?(lipids?|lipid (profile|panel)( test)?)( fasting)?$/,
    parts: {
      cholesterol: ["total cholesterol", "cholesterol", "cholesterol total", "tc"],
      ldl: ["ldl", "ldl c", "ldl cholesterol"],
      hdl: ["hdl", "hdl c", "hdl cholesterol"],
      triglycerides: ["tg", "triglyceride", "triglycerides"],
      vldl: ["vldl", "vldl c", "vldl cholesterol"],
      nonHdl: ["non hdl", "non hdl c", "non hdl cholesterol"],
      ratios: ["ldl hdl ratio", "total hdl ratio", "tc hdl ratio"],
    },
    collapseAt: 3,
  },
  {
    label: "Thyroid Function Test (T3, T4, TSH)",
    named: /^(?!.*\bfree\b).*\b(tft|thyroid (function|profile|panel))\b/,
    keepName: true,
    parts: {
      t3: ["t3", "total t3", "t3 total"],
      t4: ["t4", "total t4", "t4 total"],
      tsh: ["tsh"],
    },
    collapseAt: 3,
  },
  {
    label: "Liver Function Test (LFT)",
    named: /\b(lft|liver (function|profile|panel))\b/,
    keepName: true,
    parts: {
      totalBilirubin: ["bilirubin", "total bilirubin", "bilirubin total"],
      directBilirubin: ["direct bilirubin", "bilirubin direct"],
      indirectBilirubin: ["indirect bilirubin", "bilirubin indirect"],
      ast: ["sgot", "ast", "sgot ast", "ast sgot"],
      alt: ["sgpt", "alt", "sgpt alt", "alt sgpt"],
      alp: ["alp", "alkaline phosphatase"],
      protein: ["total protein"],
      albumin: ["albumin", "albumin serum", "serum albumin"],
      globulin: ["globulin"],
    },
    collapseAt: 4,
  },
  {
    label: "Complete Blood Count (CBC)",
    named: /\b(cbc|complete blood count)\b/,
    keepName: true,
    parts: {
      hb: ["hb", "hemoglobin", "haemoglobin", "hemoglobin hb", "haemoglobin hb"],
      wbc: ["wbc", "tlc", "total leucocyte count"],
      dlc: ["dlc", "differential leucocyte count"],
      rbc: ["rbc", "rbc count"],
      platelets: ["platelets", "platelet count", "platelets count"],
      pcv: ["pcv", "packed cell volume"],
      mcv: ["mcv"],
      mch: ["mch"],
      mchc: ["mchc"],
    },
    collapseAt: 4,
  },
  {
    label: "Kidney Function Test (KFT)",
    named: /\b(kft|rft|(kidney|renal) (function|profile|panel))\b/,
    keepName: true,
    parts: {
      urea: ["urea", "blood urea", "bun", "blood urea nitrogen"],
      creatinine: ["creatinine", "serum creatinine", "s creatinine", "creatinine serum"],
      egfr: ["egfr"],
    },
    collapseAt: Infinity,
  },
];

const plain = (name) =>
  String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function packageParts(name) {
  const text = plain(name);
  const found = PACKAGE.parts.filter((p) => text.search(p.pattern) >= 0);
  if (!found.length) return [];
  const rest = found
    .reduce((left, p) => left.replace(p.pattern, " "), text)
    .replace(PACKAGE.filler, " ");
  return rest.trim() ? [] : found.map((p) => p.label);
}

function profilePart(profile, name) {
  const text = plain(name);
  return Object.keys(profile.parts).find((part) => profile.parts[part].includes(text)) ?? null;
}

function replaceWith(names, belongs, label) {
  const first = names.findIndex(belongs);
  return names.flatMap((name, i) => (i === first ? [label] : belongs(name) ? [] : [name]));
}

function joinPackage(names) {
  const ordered = new Set(names.flatMap(packageParts));
  if (!ordered.size) return names;
  const label = PACKAGE.parts
    .map((p) => p.label)
    .filter((part) => ordered.has(part))
    .join(" + ");
  return ordered.size > 1 ? replaceWith(names, (n) => packageParts(n).length > 0, label) : names;
}

function joinProfile(names, profile) {
  const isNamed = (n) => profile.named.test(plain(n));
  const title = names.find(isNamed);
  const parts = new Set(names.map((n) => profilePart(profile, n)).filter(Boolean));
  if (!title && parts.size < profile.collapseAt) return names;
  const label = title && profile.keepName ? title : profile.label;
  return replaceWith(names, (n) => isNamed(n) || profilePart(profile, n) !== null, label);
}

export function groupTestNames(names) {
  const list = (names || []).map((n) => String(n ?? "").trim()).filter(Boolean);
  return PROFILES.reduce(joinProfile, joinPackage(list));
}

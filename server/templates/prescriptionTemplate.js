import { TRENDS_CSS, biomarkerTrendsHtml } from "./prescriptionTrends.js";
import { PARAM_TABLE_CSS, vitalsListHtml } from "./prescriptionParameterTable.js";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { MED_CATEGORIES, detectMedCategory } from "../config/medicationCategories.js";
import { sortDiagnoses } from "../utils/diagnosisSort.js";
import { followUpDueDate, pickNextVisit, skipOffDays } from "../../shared/followUp.js";
import { toLocal10 } from "../../shared/phone.js";
import { formatTime } from "../../shared/slotTemplates.js";
import { summariseExam, summariseHistory } from "../../shared/newPatientWorkup.js";
import { DEFAULT_HOSPITAL, normalizeHospital } from "../services/prescriptionFooter.js";

const HOSPITAL_NAME = DEFAULT_HOSPITAL.name;
const HOSPITAL_ADDRESS = DEFAULT_HOSPITAL.address;
const HOSPITAL_PHONE = DEFAULT_HOSPITAL.phone;

const LOGO_MIME = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

const assetDataUri = (prefix) => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "assets");
  try {
    const file = readdirSync(dir)
      .filter((f) => f.toLowerCase().startsWith(prefix) && LOGO_MIME[extname(f).toLowerCase()])
      .sort()[0];
    if (!file) return "";
    const mime = LOGO_MIME[extname(file).toLowerCase()];
    return `data:${mime};base64,${readFileSync(join(dir, file)).toString("base64")}`;
  } catch {
    return "";
  }
};

export const DEFAULT_LOGO_DATA_URI = assetDataUri("logo");
export const NABH_LOGO_DATA_URI = assetDataUri("nabh");

function promoHtml(footer, logo = DEFAULT_LOGO_DATA_URI) {
  const lines = (footer?.serviceLines || []).map((l) => String(l).trim()).filter(Boolean);
  const appLine = String(footer?.appLine || "").trim();
  const storeLine = String(footer?.storeLine || "").trim();
  if (!lines.length && !appLine && !storeLine) return "";

  const mark = logo && (appLine || storeLine) ? `<img src="${logo}" alt="">` : "";
  const svc = lines.map((l) => `<div>${escape(l)}</div>`).join("");
  const app =
    appLine || storeLine
      ? `<div class="rx-promo-app">
      ${mark}
      <div class="rx-promo-txt">
        ${appLine ? `<div class="rx-promo-ttl">${escape(appLine)}</div>` : ""}
        ${storeLine ? `<div class="rx-promo-sub">${escape(storeLine)}</div>` : ""}
      </div>
    </div>`
      : "";
  return `<div class="rx-promo">
    <div class="rx-promo-svc">${svc}</div>
    ${app}
  </div>`;
}

function letterheadHtml(docNameHtml, docCredHtml, logoDataUri = DEFAULT_LOGO_DATA_URI, hospital) {
  const hosp = normalizeHospital(hospital);
  const brand = logoDataUri
    ? `<img class="rx-hosp-logo" src="${logoDataUri}" alt="${escape(hosp.name)}">`
    : `<div class="rx-hosp-name">${escape(hosp.name)}</div>`;
  const nabh = NABH_LOGO_DATA_URI
    ? `<div class="rx-logo"><img src="${NABH_LOGO_DATA_URI}" alt="NABH accredited"></div>`
    : "";
  return `<div class="rx-header">
    <div class="rx-header-top">
      <div class="rx-hosp">
        ${brand}
      </div>
      ${nabh}
      <div class="rx-doc">
        <div class="rx-doc-name">${docNameHtml}</div>
        <div class="rx-doc-cred">${docCredHtml}</div>
      </div>
    </div>
    <div class="rx-hosp-tag">${escape(hosp.address)} &middot; ${escape(hosp.phone)}</div>
  </div>`;
}

const cleanNote = (notes) => {
  if (!notes) return "";
  const trimmed = String(notes).trim();
  if (/^healthray:[\w-]+$/i.test(trimmed)) return "";
  if (/^healthray:[\w-]+\s*[—–-]+\s*$/i.test(trimmed)) return "";
  const m = trimmed.match(/^healthray:[\w-]+\s*[—–-]+\s*(.+)$/i);
  if (m) return m[1].trim();
  return trimmed.replace(/healthray:[\w-]+\s*[—–-]*\s*/gi, "").trim();
};

const stripHealthrayId = (s) => {
  if (s == null) return s;
  return String(s)
    .replace(/healthray:[\w-]+\s*[—–-]+\s*/gi, "")
    .replace(/healthray:[\w-]+/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s—–-]+|[\s—–-]+$/g, "");
};

const val = (v) => {
  if (v == null) return null;
  const s = String(v).trim();
  return s === "" || s === "null" ? null : s;
};

const timingWords = (text) =>
  String(text || "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/\b(minutes|minute|mins)\b/g, "min")
    .replace(/\b(hours|hour|hrs)\b/g, "hr")
    .split(/[^a-z0-9/]+/)
    .filter(Boolean);

const remarkOf = (m) => val(m.clinical_note) || val(m.timing);

const clockMinutes = (value) => {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(value || "").trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

const doseTimesOf = (m) => {
  const times =
    Array.isArray(m.times_of_day) && m.times_of_day.length ? m.times_of_day : [m.time_of_day];
  return times
    .map(clockMinutes)
    .filter((minutes) => minutes != null)
    .map(formatTime)
    .join(", ");
};

const doseTimesHtml = (m) => {
  const times = doseTimesOf(m);
  return times ? `<div class="rx-med-timing">${escape(times)}</div>` : "";
};

const timingShown = (timing, instructions) => {
  const words = timingWords(timing);
  if (!words.length) return "";
  const said = new Set(timingWords(instructions));
  return words.every((w) => said.has(w)) ? "" : timing;
};

const encodeHtml = (text) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const escape = (s) => {
  if (s == null) return "";
  if (String(s).trim() === "null") return "";
  return encodeHtml(stripHealthrayId(String(s)));
};

const reEscape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const DX_ACRONYMS = new Set([
  "ascvd",
  "copd",
  "gerd",
  "masld",
  "nafld",
  "nash",
  "pcod",
  "pcos",
  "t1dm",
  "t2dm",
  "mody",
  "lada",
]);
const DX_SMALL_WORDS = new Set(["of", "and", "with", "in", "on", "the", "to", "or", "for", "due"]);

const dxCase = (label) => {
  const text = String(label || "")
    .replace(/\s+/g, " ")
    .replace(/\s*\(\s*/g, " (")
    .replace(/\s*\)/g, ")")
    .trim();
  if (/[a-z]/.test(text) || !/[A-Z]{2}/.test(text)) return text;
  return text.replace(/[A-Za-z][A-Za-z0-9]*/g, (word, offset) => {
    const lower = word.toLowerCase();
    if (offset > 0 && DX_SMALL_WORDS.has(lower)) return lower;
    if (/\d/.test(word) || word.length <= 3 || DX_ACRONYMS.has(lower)) return word;
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  });
};

const dxKey = (d) =>
  String(d.label || d.diagnosis_id || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const uniqueDiagnoses = (list) => {
  const seen = new Set();
  return list.filter((d) => {
    const key = dxKey(d);
    if (!key || seen.has(key)) return !key;
    seen.add(key);
    return true;
  });
};

const uniqueParts = (parts) => {
  const seen = new Set();
  return parts.filter((p) => {
    const key = String(p)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "");
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const uniqueGoals = (list) => {
  const seen = new Set();
  return list.filter((g) => {
    const key = `${g.marker || ""}|${g.target_value || ""}`
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const DX_YEAR = /\b(19|20)\d{2}\b/;
const SEX_WORD = { m: "male", f: "female" };

const recordedHistory = (patient, diagnoses) => {
  const dated = diagnoses
    .map((d) => {
      const notes = cleanNote(d.notes);
      const year = val(d.since_year) || notes.match(DX_YEAR)?.[0];
      if (!year) return null;
      const since = val(d.since_year) || /\bsince\b/i.test(notes);
      const recovered = /recovered|resolved/i.test(`${d.status || ""} ${notes}`);
      const name = dxCase(d.label || d.diagnosis_id || "");
      return `${name} ${since ? `since ${year}` : `(${year})`}${recovered ? " — recovered" : ""}`;
    })
    .filter(Boolean);
  if (!dated.length) return null;
  const sex =
    SEX_WORD[
      String(patient.sex || "")
        .trim()
        .charAt(0)
        .toLowerCase()
    ];
  const who = [patient.age ? `${patient.age} yr` : "", sex || ""].filter(Boolean).join(" ");
  return [who, ...dated].filter(Boolean).join(" · ");
};

const STATUS_BADGE = {
  controlled: { bg: "#edfcf0", color: "#15803d", label: "Controlled" },
  improving: { bg: "#fef6e6", color: "#d97a0a", label: "Improving" },
  uncontrolled: { bg: "#fdf0f0", color: "#d94f4f", label: "Uncontrolled" },
  review: { bg: "#fef6e6", color: "#d97a0a", label: "Review" },
  monitoring: { bg: "#eff6ff", color: "#2563eb", label: "Monitoring" },
  stable: { bg: "#edfcf0", color: "#15803d", label: "Stable" },
  resolved: { bg: "#edfcf0", color: "#15803d", label: "Resolved" },
  active: { bg: "#fef6e6", color: "#d97a0a", label: "Active" },
};
const statusBadge = (status) => {
  const key = String(status || "").toLowerCase();
  return STATUS_BADGE[key] || { bg: "#f0f4f7", color: "#3d4f63", label: status || "" };
};

const valueColor = (val, goal, lowerBetter = true) => {
  if (val == null || goal == null) return "#1a2332";
  const v = Number(val);
  if (Number.isNaN(v)) return "#1a2332";
  const onTarget = lowerBetter ? v <= goal : v >= goal;
  const wayOff = lowerBetter ? v > goal * 1.3 : v < goal * 0.7;
  return onTarget ? "#15803d" : wayOff ? "#d94f4f" : "#d97a0a";
};

const ALIASES = {
  hba1c: ["hba1c", "a1c", "glycated haemoglobin", "glycated hemoglobin"],
  fbs: ["fbs", "fasting blood sugar", "fasting glucose", "fpg"],
  ldl: ["ldl", "ldl cholesterol", "ldl-c"],
  triglycerides: ["triglycerides", "tg"],
  creatinine: ["creatinine", "serum creatinine"],
  uacr: ["uacr", "albumin/creatinine", "urine albumin", "urine albumin creatinine ratio"],
  alt: ["alt", "sgpt", "sgpt (alt)"],
};
const OTHER_TEST_MARKERS = [/ratio/, /urine/, /(^|[^a-z])anti/];
const isExactLab = (name, aliases) =>
  aliases.includes(
    String(name || "")
      .toLowerCase()
      .trim(),
  );
const hasWord = (text, word) => {
  for (let i = text.indexOf(word); i !== -1; i = text.indexOf(word, i + 1)) {
    const before = text[i - 1] || " ";
    const after = text[i + word.length] || " ";
    if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) return true;
  }
  return false;
};
const isLooseLab = (name, aliases) => {
  const n = String(name || "").toLowerCase();
  return aliases.some(
    (a) => hasWord(n, a) && !OTHER_TEST_MARKERS.some((m) => m.test(n) && !m.test(a)),
  );
};
const findHist = (labHistory, key) => {
  if (!labHistory) return [];
  const aliases = ALIASES[key] || [key];
  const keys = Object.keys(labHistory);
  const match =
    keys.find((k) => isExactLab(k, aliases)) || keys.find((k) => isLooseLab(k, aliases));
  const hist = match ? labHistory[match] : null;
  return Array.isArray(hist) ? hist : [];
};
const findLatest = (labResults, key) => {
  if (!labResults) return null;
  const aliases = ALIASES[key] || [key];
  const arr = Array.isArray(labResults) ? labResults : Object.values(labResults).flat();
  const namesOf = (r) => [r.canonical_name, r.test_name, r.name];
  return (
    arr.find((r) => namesOf(r).some((n) => isExactLab(n, aliases))) ||
    arr.find((r) => namesOf(r).some((n) => isLooseLab(n, aliases))) ||
    null
  );
};

const dmyDate = (ymd) => {
  const [y, m, d] = String(ymd || "")
    .slice(0, 10)
    .split("-");
  return y && m && d ? `${d}-${m}-${y}` : String(ymd || "");
};

const gapText = (fromYmd, toYmd) => {
  if (!fromYmd || !toYmd) return "";
  const days = Math.round(
    (new Date(`${toYmd}T00:00:00Z`) - new Date(`${fromYmd.slice(0, 10)}T00:00:00Z`)) / 86400000,
  );
  if (!(days > 0)) return "";
  if (days < 14 && days % 7 !== 0) return `${days} days`;
  const weeks = Math.round(days / 7);
  return `${weeks} ${weeks === 1 ? "week" : "weeks"}`;
};

const fmtDateLong = (d) => {
  if (!d) return "";
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return String(d);
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
};

const holdText = (m, fromYmd) => {
  if (m.change_type !== "paused") return null;
  if (m.hold_until === "indefinite") return "On hold until the doctor resumes it";
  if (!m.resume_on) return m.hold_until === "next_visit" ? "On hold until next visit" : "";
  const until = fmtDateLong(`${String(m.resume_on).slice(0, 10)}T00:00:00`);
  const span = gapText(fromYmd, m.resume_on);
  if (m.hold_until === "next_visit") {
    return `On hold until next visit · ${until}${span ? ` (${span})` : ""}`;
  }
  return span ? `On hold for ${span} · until ${until}` : `On hold until ${until}`;
};

const MED_GROUP_RANK = MED_CATEGORIES.reduce((acc, c) => {
  acc[c.id] = c.rank;
  return acc;
}, {});

const sortMedsClinically = (meds) =>
  meds
    .map((m, i) => ({ m, i, rank: MED_GROUP_RANK[detectMedCategory(m)] ?? 45 }))
    .sort(
      (a, b) =>
        (a.m.rx_position ?? Infinity) - (b.m.rx_position ?? Infinity) ||
        a.rank - b.rank ||
        a.i - b.i,
    )
    .map((x) => x.m);

const splitMeds = (activeMeds = []) => {
  // Belt-and-braces: drop any stopped meds even if the client forgot to filter
  const live = activeMeds.filter((m) => m.is_active !== false);
  const ownMeds = sortMedsClinically(live.filter((m) => detectMedCategory(m) !== "external"));
  const externalMeds = live.filter((m) => detectMedCategory(m) === "external");
  return { ownMeds, externalMeds };
};

const buildChildrenMap = (meds) => {
  const map = {};
  for (const m of meds) {
    if (m.parent_medication_id) {
      (map[m.parent_medication_id] ||= []).push(m);
    }
  }
  return map;
};

const splitTests = (tests = []) => {
  const referrals = tests.filter(
    (t) => typeof t === "object" && (t.referred_to || t.specialty || t.type === "referral"),
  );
  const labTests = tests.filter(
    (t) => typeof t === "string" || (!t.referred_to && !t.specialty && t.type !== "referral"),
  );
  return { referrals, labTests };
};

const doctorShortName = (name) => {
  if (!name) return "Doctor";
  const n = String(name)
    .replace(/^Dr\.?\s*/i, "")
    .trim();
  const parts = n.split(/\s+/);
  return `Dr. ${parts[parts.length - 1]}`;
};

const CSS = `
:root{
  --bg:#f0f4f7;--white:#fff;--ink:#1a2332;--ink2:#3d4f63;--ink3:#6b7d90;
  --bd:#dde3ea;--bd2:#c4cdd8;
  --tl:#009e8c;--tll:#e6f6f4;--tlb:rgba(0,158,140,.22);
  --nv:#0e2240;
  --re:#d94f4f;--rel:#fdf0f0;--reb:rgba(217,79,79,.18);
  --am:#d97a0a;--aml:#fef6e6;--amb:rgba(217,122,10,.18);
  --gn:#15803d;--gnl:#edfcf0;--gnb:rgba(21,128,61,.18);
  --sk:#2563eb;--skl:#eff6ff;
  --sh:0 1px 3px rgba(0,0,0,.08);
  --r:10px;--fb:'Outfit',sans-serif;--fd:'Instrument Serif',serif;--fm:'Outfit',sans-serif;
  --fs-label:10px;--fs-meta:10.5px;--fs-body:11.5px;--fs-name:12.5px;--fs-head:14px;
}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:var(--fb);color:var(--ink);background:var(--white);font-size:var(--fs-body);line-height:1.4;font-variant-numeric:tabular-nums}

.rx-page{background:var(--white);border:1px solid var(--bd);border-radius:var(--r);margin-bottom:16px;overflow:hidden;-webkit-box-decoration-break:clone;box-decoration-break:clone}
.rx-sheet{width:100%;border-collapse:collapse;border-spacing:0}
.rx-sheet>thead{display:table-header-group}
.rx-sheet>thead>tr>td,.rx-sheet>tbody>tr>td{padding:0;vertical-align:top}
.rx-header{background:var(--nv);padding:11px 16px 9px}
.rx-header-top{display:flex;align-items:center;justify-content:space-between;gap:16px}
.rx-hosp{flex:1 1 0;min-width:0}
.rx-hosp-name{font-family:var(--fd);font-size:22px;color:#fff;font-style:italic}
/* The address sits on its own full-width line under the row rather than under
   the hospital name: in a three-column header it only gets a third of the page
   and orphans the phone number onto a second line. */
.rx-hosp-tag{font-size:var(--fs-meta);color:rgba(255,255,255,.5);margin-top:6px;padding-top:6px;border-top:1px solid rgba(255,255,255,.12)}
.rx-logo{flex:0 0 auto;display:flex;align-items:center;justify-content:center}
.rx-hosp-logo{height:38px;width:auto;display:block}
.rx-logo img{height:44px;width:auto;display:block}
.rx-doc{flex:1 1 0;text-align:right}
.rx-doc-name{font-size:13px;font-weight:700;color:#fff}
.rx-doc-cred{font-size:var(--fs-meta);color:rgba(255,255,255,.5);line-height:1.6;margin-top:2px}
.rx-patient-bar{background:var(--bg);padding:10px 16px;display:flex;justify-content:space-between;align-items:center;gap:16px;border-bottom:1px solid var(--bd)}
.rx-pt-phone{flex:0 0 auto;text-align:right;font-size:var(--fs-body);font-weight:600;color:var(--nv);white-space:nowrap}
.rx-pt-name{font-size:var(--fs-head);font-weight:700;color:var(--nv)}
.rx-pt-meta{font-size:var(--fs-meta);color:var(--ink3)}
.rx-body{padding:14px 16px 6px;-webkit-box-decoration-break:clone;box-decoration-break:clone}

.rx-summary-block{background:var(--tll);border:1px solid var(--tlb);border-radius:7px;padding:10px 14px;margin-bottom:16px;font-size:var(--fs-body);line-height:1.55;color:var(--ink)}
.rx-summary-block .sum-title{font-size:var(--fs-label);font-weight:800;text-transform:uppercase;letter-spacing:.1em;color:var(--tl);margin:0 0 4px}
.rx-summary-block p{margin:0}
.rx-summary-block p+p{margin-top:6px}
.rx-summary-tests{margin-top:8px;padding-top:8px;border-top:1px solid var(--tlb)}
.rx-body>.rx-summary-block--tests:not(:first-child){margin-top:16px}
.rx-summary-tests-title{font-size:var(--fs-label);font-weight:800;text-transform:uppercase;letter-spacing:.1em;color:var(--tl);margin-bottom:5px}
.rx-summary-tests-list{display:flex;flex-wrap:wrap;gap:4px}
.rx-summary-test-chip{font-size:var(--fs-label);font-weight:600;padding:2px 8px;border-radius:10px;background:var(--bg);border:1px solid var(--tlb);color:var(--ink2)}

.rx-complaints{font-size:var(--fs-body);line-height:1.5;color:var(--ink)}
.rx-history b{font-weight:600;color:var(--ink2)}
.rx-history>div{break-inside:avoid}
.rx-advice{margin:0;padding-left:18px;font-size:var(--fs-body);line-height:1.55;color:var(--ink)}
.rx-admit{margin:0 0 12px;padding:8px 12px;border:2px solid var(--ink);border-radius:6px;font-size:var(--fs-body);font-weight:700;color:var(--ink)}
.rx-notes{margin:0;font-size:var(--fs-body);line-height:1.55;color:var(--ink);white-space:pre-line;overflow-wrap:anywhere}
.rx-section-title{font-size:var(--fs-label);font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--ink3);margin-bottom:8px;margin-top:18px;padding-bottom:5px;border-bottom:1px solid var(--bd);break-inside:avoid;break-after:avoid}
.rx-med-cat{display:flex;align-items:center;gap:6px;font-size:var(--fs-label);font-weight:700;color:var(--ink2);text-transform:uppercase;letter-spacing:.08em;background:#f5f7fa;padding:4px 8px;border-left:3px solid var(--tl);margin:10px 0 2px}
.rx-med-cat-count{font-size:var(--fs-label);font-weight:600;color:var(--ink3);text-transform:none;letter-spacing:0}
.rx-dx{display:flex;gap:10px;align-items:flex-start;padding:5px 8px 5px 0;border-bottom:1px solid var(--bd);break-inside:avoid}
.rx-dx:last-child{border-bottom:none}
.rx-dx-num{font-family:var(--fm);font-size:var(--fs-meta);color:var(--ink3);flex-shrink:0;min-width:22px;padding-top:1px}
.rx-dx-body{flex:1;min-width:0}
.rx-dx-name{font-size:var(--fs-name);font-weight:600;color:var(--ink);line-height:1.35}
.rx-dx-meta{font-weight:400;font-size:var(--fs-meta);color:var(--ink3);margin-left:6px}
.rx-dx-detail{font-size:var(--fs-meta);color:var(--ink3);margin-top:2px;line-height:1.45}
.rx-dx-sep{color:var(--bd2);margin:0 6px}
.rx-dx-badge{flex-shrink:0;font-size:var(--fs-label);font-weight:700;padding:2px 8px;border-radius:4px;margin-top:1px;text-transform:uppercase;letter-spacing:.04em}
.rx-dx-bio{font-size:var(--fs-meta);color:var(--ink2);font-weight:500}
.rx-dx-bio b{color:var(--ink);font-weight:700}
.rx-dx-bio .arrow-up{color:#dc2626;font-weight:700}
.rx-dx-bio .arrow-down{color:#16a34a;font-weight:700}
.rx-dx-text{font-size:var(--fs-name);font-weight:600;color:var(--ink);line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere}
.rx-dx-bio .arrow-flat{color:#6b7280;font-weight:700}
.rx-dx-bio .meta{color:var(--ink3)}

.rx-goals-block{break-inside:avoid}
.rx-goals{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;break-inside:avoid}
.rx-goal{background:var(--bg);border-radius:6px;padding:8px 10px;border-left:3px solid var(--tl);break-inside:avoid}
.rx-goal-label{font-size:var(--fs-label);font-weight:700;color:var(--tl);margin-bottom:3px}
.rx-goal-val{font-family:var(--fm);font-size:var(--fs-name);font-weight:600}
.rx-goal-current{font-size:var(--fs-meta);color:var(--ink3);margin-top:2px}


.rx-med{display:flex;gap:10px;align-items:flex-start;padding:5px 0;line-height:1.3;border-bottom:1px solid var(--bg);break-inside:avoid}
.rx-med:last-child{border:none}
.rx-med-num{font-family:var(--fm);font-size:var(--fs-meta);color:var(--ink3);flex-shrink:0;min-width:22px;padding-top:1px}
.rx-med-body{flex:1;min-width:0;word-break:break-word;overflow-wrap:break-word}
.rx-med-name{font-size:var(--fs-name);font-weight:700;color:var(--ink)}
.rx-med-brand{font-size:var(--fs-meta);color:var(--ink3)}
.rx-med-instr{font-size:var(--fs-meta);color:var(--ink2);margin-top:2px;word-break:break-word;overflow-wrap:break-word}
.rx-med-right{text-align:right;flex-shrink:0;max-width:40%;min-width:0;word-break:break-word;overflow-wrap:break-word}
.rx-med-dose{font-family:var(--fm);font-size:var(--fs-body);font-weight:600;word-break:break-word;overflow-wrap:break-word}
.rx-med-timing{font-size:var(--fs-meta);color:var(--ink3)}
.rx-med-held .rx-med-name,.rx-med-held .rx-med-dose{color:var(--ink3)}
.rx-hold-badge{font-size:var(--fs-label);background:var(--aml);color:var(--am);font-weight:700;padding:1px 6px;border-radius:4px;margin-left:6px;border:1px solid var(--amb);letter-spacing:.04em}
.rx-med-hold{font-size:var(--fs-meta);font-weight:700;color:var(--am);margin-top:2px}
.rx-ext-badge{font-size:var(--fs-label);background:var(--skl);color:var(--sk);font-weight:700;padding:1px 6px;border-radius:4px;margin-left:6px}
.rx-med-sub{padding-left:38px;background:#fafbfc;border-bottom:none;border-left:3px solid var(--tl);margin-left:14px}
.rx-med-sub .rx-med-name{font-size:var(--fs-body);font-weight:600}
.rx-med-sub .rx-med-arrow{color:var(--ink3);margin-right:6px;font-size:13px}
.rx-sub-badge{font-size:var(--fs-label);background:#eef2ff;color:#4338ca;font-weight:700;padding:1px 6px;border-radius:4px;margin-left:6px}
.rx-cat-badge{font-size:var(--fs-label);background:#f1f5f9;color:#475569;font-weight:700;padding:1px 6px;border-radius:4px;margin-left:10px;border:1px solid #e2e8f0}
.rx-med-group-header{display:flex;align-items:center;gap:8px;padding:6px 10px;background:#f8fafc;border-bottom:1px solid var(--bd)}
.rx-med-group-label{font-size:var(--fs-label);font-weight:700;color:var(--ink2);text-transform:uppercase;letter-spacing:.05em}
.rx-med-group-count{font-size:var(--fs-meta);color:var(--ink3)}
.rx-sub-cond{font-size:var(--fs-meta);color:var(--ink3);margin-top:1px;font-style:italic}

.rx-ref-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.rx-ref{background:var(--skl);border-radius:6px;padding:9px 11px;border-left:3px solid var(--sk);break-inside:avoid}
.rx-ref-title{font-size:var(--fs-label);font-weight:700;color:var(--sk);margin-bottom:4px}
.rx-ref-body{font-size:var(--fs-body);color:var(--ink);line-height:1.5}
.rx-nv-block{break-inside:avoid}
.rx-ref-grid+.rx-fu{margin-top:8px}
.rx-fu{break-inside:avoid;line-height:1.5}
.rx-fu-caps{font-weight:800;color:var(--ink);text-transform:uppercase;letter-spacing:.02em}
.rx-fu-date{font-weight:700;color:var(--ink);margin-top:2px}
.rx-fu-note{font-size:var(--fs-body);color:var(--ink);margin-top:4px;white-space:pre-line}
.rx-test{background:var(--aml);border-radius:6px;padding:9px 11px;border-left:3px solid var(--am);break-inside:avoid}
.rx-test-title{font-size:var(--fs-label);font-weight:700;color:var(--am);margin-bottom:4px}
.rx-test-item{font-size:var(--fs-body);color:var(--ink);padding:2px 0;display:flex;gap:6px}

.rx-close{break-inside:avoid}
.rx-footer{background:var(--bg);border-top:1px solid var(--bd);padding:10px 16px;display:flex;justify-content:space-between;align-items:center}
.rx-sig{font-size:var(--fs-meta);color:var(--ink3)}
.rx-next{font-size:var(--fs-meta);font-weight:700;color:var(--nv)}

.rx-promo{background:var(--nv);padding:11px 16px;display:flex;justify-content:space-between;align-items:center;gap:18px}
.rx-promo-svc{font-size:var(--fs-meta);color:rgba(255,255,255,.72);line-height:1.75}
.rx-promo-svc div{padding-left:11px;position:relative}
.rx-promo-svc div::before{content:"";position:absolute;left:0;top:6px;width:4px;height:4px;border-radius:50%;background:var(--am)}
.rx-promo-app{display:flex;align-items:center;gap:10px;flex:0 0 auto}
.rx-promo-app img{height:30px;width:auto;display:block}
.rx-promo-txt{text-align:right}
.rx-promo-ttl{font-size:var(--fs-meta);font-weight:700;color:#fff}
.rx-promo-sub{font-size:var(--fs-label);color:rgba(255,255,255,.55);margin-top:1px}

@page{size:A4;margin:14mm 10mm}
`;

const labelledLines = (lines) =>
  lines.map(({ label, value }) => `<div><b>${escape(label)}:</b> ${escape(value)}</div>`).join("");

function workupHistoryHtml(workup, hideHistory) {
  const lines = summariseHistory(workup.history || {}, workup.allergy);
  if (!hideHistory) {
    return `<div class="rx-section-title">History</div>
    <div class="rx-complaints rx-history">${labelledLines(lines)}</div>`;
  }
  const allergies = lines.filter((line) => line.label === "Allergies");
  if (!allergies.length) return "";
  return `<div class="rx-section-title">Allergies</div>
    <div class="rx-complaints rx-history">${allergies.map((line) => `<div>${escape(line.value)}</div>`).join("")}</div>`;
}

function workupHtml(workup, hideHistory) {
  const exam = summariseExam(workup.exam || {});
  const examLines = exam.lines.map(({ region, findings }) => ({
    label: region,
    value: findings.join(", "),
  }));
  if (exam.restNormal)
    examLines.push({
      label: exam.lines.length ? "Rest of the examination" : "Examination",
      value: "NAD",
    });
  return `${workupHistoryHtml(workup, hideHistory)}
    ${
      examLines.length
        ? `<div class="rx-section-title">Examination</div>
           <div class="rx-complaints rx-history">${labelledLines(examLines)}</div>`
        : ""
    }`;
}

const PROVISIONAL_CSS = `
.rx-provisional{border:2px dashed #000;color:#000;text-align:center;padding:6px 10px;margin:6px 0 2px;font-size:12px;letter-spacing:.4px}
.rx-provisional b{font-size:13px;letter-spacing:1px}
`;

const provisionalBannerHtml = () =>
  `<div class="rx-provisional"><b>PROVISIONAL — NOT FINAL</b> · for reference until the consultation is finalized</div>`;

function buildPrescriptionHtml(data = {}) {
  const {
    patient = {},
    doctor = {},
    summary = {},
    activeDx: activeDxInput = [],
    complaints = [],
    history: writtenHistory = null,
    advice = null,
    rxNotes = null,
    referralNote = null,
    monitoringNote = null,
    needsAdmission = false,
    activeMeds = [],
    latestVitals = {},
    prevVitals = {},
    vitalsHistory = [],
    labResults = [],
    labHistory = {},
    consultations = [],
    goals: goalsInput = [],
    appt_plan = null,
    workup = null,
    hideHistory = false,
    diagnosisText = null,
    floorTests = [],
    doctorOffWeekdays = [],
    doctorOpenDates = [],
  } = data;

  const activeDx = uniqueDiagnoses(sortDiagnoses(activeDxInput) || []);
  const goals = uniqueGoals(goalsInput || []);
  const history = hideHistory ? null : writtenHistory || recordedHistory(patient, activeDx);

  const today = data.rxDate || new Date().toISOString().split("T")[0];
  const latestCon = consultations?.[0]?.con_data || {};
  const followUp =
    pickNextVisit(
      [latestCon.follow_up, appt_plan?.follow_up],
      undefined,
      doctorOffWeekdays,
      doctorOpenDates,
    ) || {};
  const _notEmpty = (arr) => (Array.isArray(arr) && arr.length > 0 ? arr : null);
  const testName = (t) => (typeof t === "string" ? t : t?.name || t?.test || "");
  const mergeTests = (...lists) => {
    const seen = new Set();
    const out = [];
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const t of list) {
        const key = testName(t).trim().toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(t);
      }
    }
    return out;
  };
  const tests =
    _notEmpty(
      mergeTests(
        latestCon.investigations_to_order,
        latestCon.investigations_ordered,
        latestCon.tests_ordered,
        latestCon.follow_up?.tests_to_bring,
      ),
    ) ||
    _notEmpty(appt_plan?.investigations_to_order) ||
    [];
  const followUpWith =
    [latestCon.follow_up_with, appt_plan?.follow_up_with]
      .map((v) => (typeof v === "string" ? v.trim() : ""))
      .find((v) => /[\p{L}\p{N}]/u.test(v) && v.toLowerCase() !== "null") || "";
  const nextVisitNames = new Set(
    mergeTests(latestCon.follow_up?.tests_to_bring, appt_plan?.follow_up?.tests_to_bring).map((t) =>
      testName(t).trim().toLowerCase(),
    ),
  );
  const nextVisitNote = [followUpWith, followUp.notes]
    .filter((v) => typeof v === "string")
    .join(" ")
    .toLowerCase();
  const namedInNextVisitNote = (name) =>
    !!name && new RegExp(`(^|[^a-z0-9])${reEscape(name)}([^a-z0-9]|$)`).test(nextVisitNote);
  const orderedTests = mergeTests(
    tests.filter((t) => {
      const name = testName(t).trim().toLowerCase();
      return (
        t?.urgency !== "next_visit" && !nextVisitNames.has(name) && !namedInNextVisitNote(name)
      );
    }),
    floorTests,
  );
  // ── Lab values (latest)
  const hba1c = findLatest(labResults, "hba1c");
  const fbs = findLatest(labResults, "fbs");
  const ldl = findLatest(labResults, "ldl");
  const tg = findLatest(labResults, "triglycerides");
  const creatinine = findLatest(labResults, "creatinine");
  const uacr = findLatest(labResults, "uacr");
  const tsh = findLatest(labResults, "tsh");
  const egfr = findLatest(labResults, "egfr");
  const alt = findLatest(labResults, "alt");

  const { ownMeds, externalMeds } = splitMeds(activeMeds);
  const split = splitTests(tests);
  const labTests = split.labTests;
  const referrals = [...split.referrals, ...(Array.isArray(data.referrals) ? data.referrals : [])];

  const sexInitial = String(patient.sex || "")
    .trim()
    .charAt(0)
    .toUpperCase();
  const patientQualifier = [
    patient.age != null && patient.age !== "" ? `${patient.age} Y` : "",
    sexInitial,
  ]
    .filter(Boolean)
    .join(" / ");
  const patientTitle = [patient.name || "", patientQualifier ? `(${patientQualifier})` : ""]
    .filter(Boolean)
    .join(" ");

  const phoneDigits = toLocal10(patient.phone);
  const patientPhone =
    phoneDigits.length === 10
      ? `+91 ${phoneDigits.slice(0, 5)} ${phoneDigits.slice(5)}`
      : phoneDigits;
  const patientUhid = patient.file_no || patient.id;
  const patientMeta = [patientUhid ? `UHID: ${patientUhid}` : "", fmtDateLong(today)]
    .filter(Boolean)
    .join(" · ");

  const credLines = [];
  if (doctor.qualification) credLines.push(escape(doctor.qualification));
  if (doctor.designation) credLines.push(escape(doctor.designation));
  const docCredHtml = credLines.join("<br>");

  const findBioHistory = (names, limit = 6) => {
    if (!labResults?.length) return [];
    const out = [];
    for (const l of labResults) {
      if (l.result == null) continue;
      const cn = String(l.canonical_name || "").toLowerCase();
      const tn = String(l.test_name || "").toLowerCase();
      if (names.some((n) => cn === n.toLowerCase() || tn === n.toLowerCase())) {
        const v = parseFloat(l.result);
        if (!Number.isNaN(v)) out.push({ value: v, date: l.test_date });
      }
      if (out.length >= limit) break;
    }
    return out;
  };
  const fmtNum = (v) => {
    if (v == null || Number.isNaN(Number(v))) return String(v ?? "");
    const n = Number(v);
    if (Number.isInteger(n)) return String(n);
    return Number(n.toFixed(1)).toString();
  };
  const renderBio = (label, unit, curr, first, target, lowerIsBetter = true) => {
    const cur = Number(curr);
    let arrowHtml = "";
    let metaParts = [];
    if (first != null && !Number.isNaN(Number(first))) {
      const f = Number(first);
      const diff = cur - f;
      const pct = Math.abs(diff / (f || 1)) * 100;
      if (pct < 3) {
        arrowHtml = `<span class="arrow-flat">→</span>`;
      } else {
        const improving = lowerIsBetter ? diff < 0 : diff > 0;
        const arrow = improving ? "↓" : "↑";
        arrowHtml = `<span class="${improving ? "arrow-down" : "arrow-up"}">${arrow}</span>`;
      }
      metaParts.push(`${arrowHtml} from ${escape(fmtNum(f))}${escape(unit)}`);
    }
    if (target) metaParts.push(`target ${escape(target)}`);
    const meta = metaParts.length ? ` <span class="meta">(${metaParts.join(" · ")})</span>` : "";
    return `<span class="rx-dx-bio"><b>${escape(label)} ${escape(fmtNum(cur))}${escape(unit)}</b>${meta}</span>`;
  };

  const latestParam = (key) =>
    (data.rxParameters?.rows || [])
      .find((r) => r.key === key)
      ?.values?.filter((v) => v != null && v !== "")
      .at(-1) ?? null;

  const bioTagFor = (dx) => {
    const id = String(dx.diagnosis_id || "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    const lbl = String(dx.label || "").toLowerCase();
    const text = `${id} ${lbl}`;
    const tags = [];
    const oldestOf = (h) => (h.length >= 2 ? h[h.length - 1].value : null);

    if (text.includes("dm2") || text.includes("dm1") || text.includes("diabetes")) {
      const h = findBioHistory(["HbA1c", "Glycated Hemoglobin", "A1c", "HBA1C"]);
      const f = findBioHistory(["FBS", "Fasting Glucose", "Fasting Blood Sugar", "FPG"]);
      if (h.length > 0) {
        tags.push(renderBio("HbA1c", "%", h[0].value, oldestOf(h), "≤ 7%", true));
      }
      if (f.length > 0) {
        tags.push(renderBio("FPG", " mg/dL", f[0].value, oldestOf(f), "≤ 130 mg/dL", true));
      }
      if (tags.length) return tags;
    }
    if (text.includes("nephropathy")) {
      const h = findBioHistory(["UACR", "Urine ACR"]);
      if (h.length > 0) {
        return [renderBio("UACR", " mg/g", h[0].value, oldestOf(h), "< 30 mg/g", true)];
      }
    }
    if (text.includes("htn") || text.includes("hypertension")) {
      const sys = latestVitals?.bp_sys || latestVitals?.bpSys;
      const dia = latestVitals?.bp_dia || latestVitals?.bpDia;
      if (sys) {
        return [
          `<span class="rx-dx-bio"><b>BP ${escape(sys)}/${escape(dia || "?")} mmHg</b> <span class="meta">(target ≤ 130/80)</span></span>`,
        ];
      }
    }
    if (text.includes("lipid") || text.includes("dyslipid") || text.includes("cholesterol")) {
      const h = findBioHistory(["LDL", "LDL Cholesterol", "LDL-C", "LDL CHOLESTEROL-DIRECT"]);
      if (h.length > 0) {
        return [renderBio("LDL", " mg/dL", h[0].value, oldestOf(h), "≤ 100 mg/dL", true)];
      }
    }
    if (text.includes("thyroid") || text.includes("hashimoto") || text.includes("graves")) {
      const h = findBioHistory(["TSH", "Thyroid Stimulating Hormone"]);
      if (h.length > 0) {
        return [renderBio("TSH", " mIU/L", h[0].value, oldestOf(h), "0.5–4.5 mIU/L", true)];
      }
    }
    if (text.includes("obesity") || text.includes("adiposity") || text.includes("bmi")) {
      const bmi = latestVitals?.bmi || latestParam("bmi");
      const wt = latestVitals?.weight;
      if (bmi) {
        tags.push(
          `<span class="rx-dx-bio"><b>BMI ${escape(fmtNum(bmi))}</b> <span class="meta">(target &lt; 25)</span></span>`,
        );
      }
      const wc = latestVitals?.waist || latestParam("waist");
      if (wc) tags.push(`<span class="rx-dx-bio"><b>WC ${escape(fmtNum(wc))} cm</b></span>`);
      else if (wt) tags.push(`<span class="rx-dx-bio"><b>${escape(fmtNum(wt))} kg</b></span>`);
      if (tags.length) return tags;
    }
    if (text.includes("nafld") || text.includes("masld") || text.includes("fatty liver")) {
      const alt = findBioHistory(["ALT", "SGPT"]);
      if (alt.length > 0) {
        return [renderBio("ALT", " U/L", alt[0].value, oldestOf(alt), "≤ 40 U/L", true)];
      }
    }
    if (text.includes("ckd") || text.includes("kidney")) {
      const eg = findBioHistory(["eGFR", "Estimated GFR"]);
      const cr = findBioHistory(["Creatinine", "Serum Creatinine"]);
      if (eg.length > 0) {
        tags.push(renderBio("eGFR", " mL/min", eg[0].value, oldestOf(eg), "≥ 60 mL/min", false));
      }
      if (cr.length > 0) {
        tags.push(renderBio("Cr", " mg/dL", cr[0].value, oldestOf(cr), null, true));
      }
      if (tags.length) return tags;
    }
    return null;
  };

  const dxHtml = activeDx
    .map((d, i) => {
      const badge = statusBadge(d.status);
      const metaParts = [];
      if (d.since_year) metaParts.push(`Since ${escape(d.since_year)}`);
      if (d.age_of_onset) metaParts.push(`Age of onset: ${escape(d.age_of_onset)} yrs`);
      const cleanedNotes = cleanNote(d.notes);
      if (cleanedNotes) metaParts.push(escape(dxCase(cleanedNotes)));
      const cleanedDetail = cleanNote(d.detail);
      if (cleanedDetail) metaParts.push(escape(dxCase(cleanedDetail)));
      const meta = uniqueParts(metaParts);
      const metaHtml = meta.length ? `<span class="rx-dx-meta">${meta.join(" · ")}</span>` : "";
      const bios = bioTagFor(d) || [];
      const bioLine = bios.join('<span class="rx-dx-sep">·</span>');
      return `
        <div class="rx-dx">
          <div class="rx-dx-num">${i + 1}.</div>
          <div class="rx-dx-body">
            <div class="rx-dx-name">${escape(dxCase(d.label || d.diagnosis_id || ""))}${metaHtml}</div>
            ${bioLine ? `<div class="rx-dx-detail">${bioLine}</div>` : ""}
          </div>
          ${
            d.status
              ? `<span class="rx-dx-badge" style="background:${badge.bg};color:${badge.color}">${escape(badge.label)}</span>`
              : ""
          }
        </div>`;
    })
    .join("");

  const writtenDx = String(diagnosisText || "").trim() ? String(diagnosisText).trimEnd() : null;
  const dxBody = writtenDx
    ? `<div class="rx-dx-text">${encodeHtml(writtenDx)}</div>`
    : activeDx.length > 0
      ? `<div class="rx-dx-list">${dxHtml}</div>`
      : "";
  const diagnosisSection = dxBody ? `<div class="rx-section-title">Diagnosis</div>${dxBody}` : "";

  // ── Goals HTML
  const goalsHtml = goals
    .map((g) => {
      const targetNum = parseFloat(g.target_value);
      const currentNum = parseFloat(g.current_value);
      const color = !Number.isNaN(targetNum) ? valueColor(currentNum, targetNum, true) : "#d97a0a";
      return `
        <div class="rx-goal">
          <div class="rx-goal-label">${escape(g.marker || "")}</div>
          <div class="rx-goal-val" style="color:${color}">${escape(g.target_value || "")}</div>
          ${
            g.current_value != null
              ? `<div class="rx-goal-current">Today: ${escape(g.current_value)}</div>`
              : ""
          }
        </div>`;
    })
    .join("");

  // ── Own medicines (flat list — no category headers)
  const ownChildrenByParent = buildChildrenMap(ownMeds);
  const ownIds = new Set(ownMeds.map((m) => m.id).filter((x) => x != null));
  const ownParents = ownMeds.filter(
    (m) => !m.parent_medication_id || !ownIds.has(m.parent_medication_id),
  );

  const renderChildMed = (child, parentName) => {
    const childPrimary = child.composition || child.name;
    return `
        <div class="rx-med rx-med-sub">
          <div class="rx-med-num"></div>
          <div class="rx-med-body">
            <div class="rx-med-name"><span class="rx-med-arrow">↳</span>${escape(childPrimary || "")}<span class="rx-sub-badge">SUPPORT</span></div>
            <div class="rx-sub-cond">${escape(child.support_condition || `for ${parentName}`)}</div>
            ${val(child.instructions) ? `<div class="rx-med-instr">${escape(child.instructions)}</div>` : ""}
          </div>
          <div class="rx-med-right">
            <div class="rx-med-dose">${escape(val(child.dose) || val(child.dosage) || val(child.frequency) || "—")}</div>
            <div class="rx-med-timing">${escape(timingShown(remarkOf(child), val(child.instructions)))}</div>
            ${doseTimesHtml(child)}
          </div>
        </div>`;
  };

  const renderOwnMedRow = (m, num) => {
    const primary = m.composition || m.name;
    const secondary = m.composition && m.name && m.name !== m.composition ? m.name : null;
    const isNew = !!m.is_new;
    const rowStyle = isNew
      ? `style="background:var(--gnl);padding:8px 10px;border-radius:6px;margin-bottom:2px;border-bottom:none"`
      : "";
    const tag = isNew
      ? `<span style="font-weight:400;font-size:11px;color:var(--gn)">🆕 New this visit</span>`
      : secondary
        ? `<span style="font-weight:400;font-size:11px;color:var(--ink3)">(${escape(secondary)})</span>`
        : "";
    const indication = Array.isArray(m.for_diagnosis)
      ? m.for_diagnosis.join(", ")
      : m.for_diagnosis || m.indication || m.purpose || "";
    const childrenHtml = (ownChildrenByParent[m.id] || [])
      .map((c) => renderChildMed(c, primary || ""))
      .join("");
    const formLabel = val(m.form) || null;
    const held = m.change_type === "paused";
    const hold = holdText(m, today);
    return `
        <div class="rx-med${held ? " rx-med-held" : ""}" ${rowStyle}>
          <div class="rx-med-num">${num}.</div>
          <div class="rx-med-body">
            <div class="rx-med-name">${escape(primary || "")} ${tag}${formLabel ? ` <span style="font-size:10px;font-weight:600;color:var(--ink3);text-transform:uppercase;letter-spacing:.04em">${escape(formLabel)}</span>` : ""}${held ? `<span class="rx-hold-badge">ON HOLD</span>` : ""}</div>
            ${hold ? `<div class="rx-med-hold">${escape(hold)}</div>` : ""}
            ${indication ? `<div class="rx-med-brand">${escape(indication)}</div>` : ""}
            ${val(m.instructions) ? `<div class="rx-med-instr">${escape(m.instructions)}</div>` : ""}
          </div>
          <div class="rx-med-right">
            <div class="rx-med-dose">${escape(val(m.dose) || val(m.dosage) || val(m.frequency) || "—")}</div>
            <div class="rx-med-timing">${escape(timingShown(remarkOf(m), val(m.instructions)))}</div>
            ${doseTimesHtml(m)}
          </div>
        </div>${childrenHtml}`;
  };

  let medCounter = 0;
  const ownMedsHtml = ownParents
    .map((m) => {
      medCounter += 1;
      return renderOwnMedRow(m, medCounter);
    })
    .join("");

  // ── External medicines
  const extChildrenByParent = buildChildrenMap(externalMeds);
  const extIds = new Set(externalMeds.map((m) => m.id).filter((x) => x != null));
  const extParents = externalMeds.filter(
    (m) => !m.parent_medication_id || !extIds.has(m.parent_medication_id),
  );
  const extMedsHtml = extParents
    .map((m) => {
      const primary = m.composition || m.name;
      const by = m.external_doctor
        ? `Prescribed by ${escape(m.external_doctor)}`
        : "Prescribed by external doctor";
      const childrenHtml = (extChildrenByParent[m.id] || [])
        .map((c) => renderChildMed(c, primary || ""))
        .join("");
      return `
        <div class="rx-med" style="background:var(--skl);padding:8px 10px;border-radius:6px;border-bottom:none">
          <div class="rx-med-num">—</div>
          <div class="rx-med-body">
            <div class="rx-med-name">${escape(primary || "")} <span class="rx-ext-badge">Typed by doctor</span></div>
            <div class="rx-med-brand">${by} · Do not modify</div>
          </div>
          <div class="rx-med-right">
            <div class="rx-med-dose">${escape(val(m.dose) || val(m.dosage) || val(m.frequency) || "—")}</div>
            <div class="rx-med-timing">${escape(remarkOf(m) || "")}</div>
            ${doseTimesHtml(m)}
            ${val(m.instructions) ? `<div class="rx-med-timing">${escape(m.instructions)}</div>` : ""}
          </div>
        </div>${childrenHtml}`;
    })
    .join("");

  // ── Referrals
  const referralsHtml =
    referrals.length > 0
      ? `<div class="rx-ref-grid">${referrals
          .map((r) => {
            const title = `${r.icon || "🩺"} ${escape(r.specialty || r.name || "Referral")}`;
            const body = [
              r.referred_to ? `Referred to ${escape(r.referred_to)}` : "",
              r.reason || r.note ? escape(r.reason || r.note) : "",
            ]
              .filter(Boolean)
              .join("<br>");
            return `
              <div class="rx-ref">
                <div class="rx-ref-title">${title}</div>
                <div class="rx-ref-body">${body}</div>
              </div>`;
          })
          .join("")}</div>`
      : "";

  // ── Footer next-visit text
  const visitDay = String(consultations?.[0]?.visit_date || today).slice(0, 10);
  const plannedDate = /^\d{4}-\d{2}-\d{2}/.test(followUp.date || "")
    ? skipOffDays(followUp.date, doctorOffWeekdays, doctorOpenDates)
    : followUpDueDate(
        visitDay,
        followUp.timing || followUp.duration,
        doctorOffWeekdays,
        doctorOpenDates,
      );
  const nextVisitDate = plannedDate && plannedDate > visitDay ? plannedDate : "";
  const nextVisitText = nextVisitDate
    ? `📅 Next visit: ${fmtDateLong(nextVisitDate)}`
    : "📅 Next visit: To be scheduled";

  const testNames = labTests.map((t) => testName(t).trim()).filter(Boolean);
  const followUpLeftover = testNames
    .reduce(
      (text, name) =>
        text.replace(
          new RegExp(`(^|[^a-z0-9])${reEscape(name.toLowerCase())}(?=[^a-z0-9]|$)`, "g"),
          "$1",
        ),
      followUpWith.toLowerCase(),
    )
    .replace(/\b(with|and|reports?|tests?|of|all|the|bring|come)\b/g, "")
    .replace(/[^a-z0-9]+/g, "");
  const followUpNote = followUpLeftover ? followUpWith : "";
  const nextVisitGap =
    String(followUp.timing || followUp.duration || "").trim() || gapText(visitDay, nextVisitDate);
  const monitoringText = String(monitoringNote || "").trim();
  const showNextVisit = nextVisitDate || testNames.length > 0 || followUpNote || monitoringText;
  const followUpWithTests = testNames.length ? ` with ${testNames.join(", ")}` : "";
  const nextVisitHtml = showNextVisit
    ? `<div class="rx-fu">
        <div class="rx-fu-caps">${escape(
          `FOLLOW UP${nextVisitGap ? ` AFTER ${nextVisitGap}` : ""}${followUpWithTests}`,
        )}</div>
        <div class="rx-fu-date">${
          nextVisitDate
            ? escape(
                `Follow-Up${nextVisitGap ? ` after ${nextVisitGap}` : ""} on ${dmyDate(nextVisitDate)}`,
              )
            : "Follow-up: to be scheduled"
        }</div>
        ${followUpNote ? `<div class="rx-fu-note"><b>Instructions:</b> ${escape(followUpNote)}</div>` : ""}
        ${monitoringText ? `<div class="rx-fu-note"><b>Monitoring:</b> ${escape(monitoringText)}</div>` : ""}
      </div>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Prescription</title>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Outfit:wght@300;400;500;600;700&display=swap" rel="stylesheet">
<style>${CSS}${TRENDS_CSS}${PARAM_TABLE_CSS}${data.provisional ? PROVISIONAL_CSS : ""}</style>
</head>
<body>
<div class="rx-page">
<table class="rx-sheet">
<thead><tr><td>
  ${letterheadHtml(escape(doctor.name || "Doctor"), docCredHtml, data.rx_logo || DEFAULT_LOGO_DATA_URI, data.rx_footer?.hospital)}
  ${data.provisional ? provisionalBannerHtml() : ""}
</td></tr></thead>
<tbody><tr><td>

  <div class="rx-patient-bar">
    <div>
      <div class="rx-pt-name">${escape(patientTitle)}</div>
      <div class="rx-pt-meta">${escape(patientMeta)}</div>
    </div>
    ${patientPhone ? `<div class="rx-pt-phone">Ph: ${escape(patientPhone)}</div>` : ""}
  </div>

  <div class="rx-body">
    ${diagnosisSection}

    ${
      needsAdmission
        ? `<div class="rx-admit" role="note">ADMISSION ADVISED — the doctor has advised that the patient be admitted to hospital.</div>`
        : ""
    }

    ${
      workup
        ? workupHtml(workup, hideHistory)
        : history
          ? `<div class="rx-section-title">Clinical history</div>
           <div class="rx-complaints rx-history">${String(history)
             .split(/\n+/)
             .map((line) => line.trim())
             .filter(Boolean)
             .map((line) => {
               const sub = line.match(/^([^:]{2,30}):\s+(.+)$/);
               return `<div>${sub ? `<b>${escape(sub[1])}:</b> ${escape(sub[2])}` : escape(line)}</div>`;
             })
             .join("")}</div>`
          : ""
    }

    ${vitalsListHtml(data.rxParameters, escape)}

    ${
      complaints.length > 0
        ? `<div class="rx-section-title">Complaints / Symptoms</div>
           <div class="rx-complaints">${complaints.map((c) => escape(c)).join(", ")}</div>`
        : ""
    }

    ${
      orderedTests.length > 0
        ? `<div class="rx-summary-block rx-summary-block--tests">
             <div class="rx-summary-tests">
               <div class="rx-summary-tests-title">Investigations ordered</div>
               <div class="rx-summary-tests-list">${orderedTests.map((t) => `<span class="rx-summary-test-chip">${escape(typeof t === "string" ? t : t.name || t.test || String(t))}</span>`).join("")}</div>
             </div>
           </div>`
        : ""
    }

    ${
      goals.length > 0
        ? `<div class="rx-goals-block">
             <div class="rx-section-title">Goals for next visit</div>
             <div class="rx-goals">${goalsHtml}</div>
           </div>`
        : ""
    }

    ${
      ownMeds.length > 0
        ? `<div class="rx-section-title">Medicines — prescribed by ${escape(doctorShortName(doctor.name))}</div>${ownMedsHtml}`
        : ""
    }

    ${
      externalMeds.length > 0
        ? `<div class="rx-section-title" style="margin-top:14px">Medicines typed by doctor</div>${extMedsHtml}`
        : ""
    }

    ${
      advice
        ? `<div class="rx-section-title">Advice</div>
           <ul class="rx-advice">${advice
             .split(/\n+/)
             .map((line) => line.trim())
             .filter(Boolean)
             .map((line) => `<li>${escape(line)}</li>`)
             .join("")}</ul>`
        : ""
    }

    ${
      referrals.length > 0 || showNextVisit
        ? `<div class="rx-nv-block">
             <div class="rx-section-title">Referrals &amp; tests for next visit</div>
             ${referralsHtml}
             ${nextVisitHtml}
           </div>`
        : ""
    }

    ${biomarkerTrendsHtml(
      { activeDx, labResults, labHistory, latestVitals, prevVitals, vitalsHistory },
      { findLatest, findHist, valueColor, escape },
    )}

    ${
      referralNote && referralNote.trim()
        ? `<div class="rx-section-title">Referral</div>
           <p class="rx-notes">${escape(referralNote.trim())}</p>`
        : ""
    }

    ${
      rxNotes && rxNotes.trim()
        ? `<div class="rx-section-title">Notes</div>
           <p class="rx-notes">${escape(rxNotes.trim())}</p>`
        : ""
    }
  </div>

  <div class="rx-close">
  <div class="rx-footer">
    <div class="rx-sig">
      <div style="font-weight:700">${escape(doctor.name || "Doctor")}</div>
      ${
        doctor.reg_no
          ? `<div style="font-size:10px;color:var(--ink3)">Reg. No. ${escape(doctor.reg_no)}</div>`
          : ""
      }
    </div>
    <div class="rx-next">${nextVisitText}</div>
  </div>

  ${promoHtml(data.rx_footer, data.rx_logo || DEFAULT_LOGO_DATA_URI)}
  </div>
</td></tr></tbody>
</table>
</div>
</body>
</html>`;
}

export {
  buildPrescriptionHtml,
  escape as escapeHtml,
  CSS as LETTERHEAD_CSS,
  letterheadHtml,
  promoHtml,
  HOSPITAL_NAME,
  HOSPITAL_ADDRESS,
  HOSPITAL_PHONE,
};

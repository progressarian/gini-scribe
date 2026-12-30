import pool from "../../config/db.js";
import { consultKey, consultKeyToWrite } from "./consultScope.js";
import { itemKey, otherDoctorMedicines } from "./consultMedicines.js";
import { splitClasses, ruleKey, brandToken } from "../../../shared/giniflowInteractions.js";
import { masterRows } from "../billing/masterCache.js";

const OTHER_DOCTOR = "another doctor today";

const DEFAULT_CLASS_KEEP_MS = 5 * 60 * 1000;
const MAX_REMEMBERED_CLASSES = 5000;

const rememberedClasses = new Map();

const classKeepMs = () => Number(process.env.INTERACTION_CLASS_CACHE_MS ?? DEFAULT_CLASS_KEEP_MS);

const rememberedClass = (name, keep) => {
  const hit = rememberedClasses.get(name);
  return hit && Date.now() - hit.at < keep ? hit.drugClass : null;
};

function rememberClass(name, drugClass) {
  if (!drugClass) return;
  if (rememberedClasses.size >= MAX_REMEMBERED_CLASSES) rememberedClasses.clear();
  rememberedClasses.set(name, { at: Date.now(), drugClass });
}

export async function resolveClasses(names, db = pool) {
  const wanted = [...new Set(names.map((n) => (n || "").trim()).filter(Boolean))];
  const keep = classKeepMs();
  if (!(keep > 0)) return lookUpClasses(wanted, db);

  const known = new Map(wanted.map((name) => [name, rememberedClass(name, keep)]));
  const looked = await lookUpClasses(
    wanted.filter((name) => !known.get(name)),
    db,
  );
  for (const [name, drugClass] of looked) rememberClass(name, drugClass);
  return new Map(wanted.map((name) => [name, known.get(name) ?? looked.get(name) ?? null]));
}

async function lookUpClasses(wanted, db) {
  if (!wanted.length) return new Map();

  const heads = wanted.map(brandToken);
  const exact = wanted.map((name) => name.replace(/[\\%_]/g, (c) => `\\${c}`));

  const { rows } = await db.query(
    `WITH wanted AS (SELECT * FROM unnest($1::text[], $2::text[], $3::text[]) AS u(name, head, exact)),
     -- Every class this brand has ever been filed under. One distinct value is
     -- an answer; two is a contradiction, and a contradiction is not an answer.
     tallied AS (
       SELECT w.name, m.drug_class, count(*)::int AS votes
         FROM wanted w
         JOIN medications m
           ON m.drug_class IS NOT NULL AND m.drug_class <> ''
          -- "Other" is a bucket, not a class. Letting it win a vote loses real
          -- findings: sildenafil is filed as Other on most rows, and the
          -- nitrate pair it belongs to is one of the few absolute
          -- contraindications in this whole rule set.
          AND m.drug_class NOT ILIKE 'other'
          AND m.drug_class NOT ILIKE 'unknown'
          AND m.drug_class NOT ILIKE 'misc%'
          AND (m.name ILIKE w.exact
               OR m.name ~* ('(^| )' || w.head || '( |$)'))
        WHERE w.head <> ''
        GROUP BY w.name, m.drug_class
     ),
     prescribed AS (
       SELECT name,
              (array_agg(drug_class ORDER BY votes DESC))[1] AS top_class,
              (array_agg(votes ORDER BY votes DESC))[1] AS top_votes,
              COALESCE((array_agg(votes ORDER BY votes DESC))[2], 0) AS runner_up
         FROM tallied GROUP BY name
     )
     SELECT w.name,
            COALESCE(
              (SELECT d.drug_class FROM drug_master d
                WHERE UPPER(d.generic_name) IN (UPPER(w.name), UPPER(w.head))
                   OR EXISTS (SELECT 1 FROM unnest(COALESCE(d.brand_names, '{}')) b
                               WHERE UPPER(b) IN (UPPER(w.name), UPPER(w.head)))
                LIMIT 1),
              (SELECT f.drug_class FROM mhg_drug_formulary f
                WHERE UPPER(f.brand) IN (UPPER(w.name), UPPER(w.head))
                   OR UPPER(f.molecule) IN (UPPER(w.name), UPPER(w.head))
                LIMIT 1)
            ) AS reference_class,
            p.top_class, p.top_votes, p.runner_up
       FROM wanted w
       LEFT JOIN prescribed p ON p.name = w.name`,
    [wanted, heads, exact],
  );

  return new Map(
    rows.map((r) => {
      if (r.reference_class) return [r.name, r.reference_class];
      const decided = r.top_class && r.top_votes > r.runner_up;
      return [r.name, decided ? r.top_class : null];
    }),
  );
}

const loadRules = async (db) => {
  const rows = await masterRows(
    db,
    `SELECT class_a, class_b, severity, note FROM giniflow_interaction_rules WHERE is_active`,
  );
  return new Map(rows.map((r) => [ruleKey(r.class_a, r.class_b), r]));
};
const expand = (meds, resolved) =>
  meds.map((m) => {
    const stated = resolved.get(m.name) || m.drugClass || null;
    return { ...m, classes: stated ? splitClasses(stated) : [] };
  });

export async function checkCombinedList(meds, db = pool) {
  const resolved = await resolveClasses(
    meds.map((m) => m.name),
    db,
  );
  const rules = await loadRules(db);
  const expanded = expand(meds, resolved);

  const findings = new Map();
  const record = (rule, key, a, b) => {
    const existing = findings.get(key);
    const medicines = [...new Set([...(existing?.medicines || []), a.name, b.name])];
    findings.set(key, {
      key,
      severity: rule.severity,
      note: rule.note,
      classes: key.split("|"),
      medicines,
      sources: [...new Set([...(existing?.sources || []), a.source, b.source])],
    });
  };

  for (let i = 0; i < expanded.length; i++) {
    for (let j = i + 1; j < expanded.length; j++) {
      const a = expanded[i];
      const b = expanded[j];
      if (a.source === OTHER_DOCTOR && b.source === OTHER_DOCTOR) continue;
      for (const ca of a.classes) {
        for (const cb of b.classes) {
          if (ca === cb) continue;
          const key = ruleKey(ca, cb);
          const rule = rules.get(key);
          if (rule) record(rule, key, a, b);
        }
      }
    }
  }

  const unchecked = expanded.filter((m) => !m.classes.length).map((m) => m.name);
  const all = [...findings.values()];
  return {
    severe: all.filter((f) => f.severity === "severe"),
    moderate: all.filter((f) => f.severity === "moderate"),
    unchecked,
    checked: expanded.length - unchecked.length,
    total: expanded.length,
    status: unchecked.length ? "partial" : expanded.length ? "checked" : "empty",
  };
}
const withoutOtherDoctor = (result, hidden) => {
  const unchecked = result.unchecked.filter((name) => !hidden.has(name));
  return {
    ...result,
    unchecked,
    total: result.total - hidden.size,
    checked: result.total - hidden.size - unchecked.length,
  };
};

export async function checkVisit(visitId, db = pool) {
  const key = await consultKey(db, visitId);
  const [{ rows: items }, { rows: external }, { rows: acks }] = await Promise.all([
    db.query(
      `SELECT medicine_name, pharmacy_match, drug_class FROM giniflow_rx_items
        WHERE visit_id = $1${key.only()} AND change_type <> 'stopped'`,
      [visitId],
    ),
    db.query(
      `SELECT m.name, m.drug_class, m.external_doctor
         FROM medications m
         JOIN giniflow_visits v ON v.patient_id = m.patient_id
        WHERE v.id = $1 AND m.is_active AND m.external_doctor IS NOT NULL`,
      [visitId],
    ),
    db.query(
      `SELECT rule_key, reason, acked_at FROM giniflow_interaction_acks
        WHERE visit_id = $1${key.only()}`,
      [visitId],
    ),
  ]);

  const own = new Set(items.map(itemKey));
  const others = (await otherDoctorMedicines(db, visitId, key.id)).filter(
    (i) => !own.has(itemKey(i)),
  );

  const meds = [
    ...items.map((i) => ({
      name: i.medicine_name,
      drugClass: i.drug_class,
      source: "prescription",
    })),
    ...external.map((e) => ({
      name: e.name,
      drugClass: e.drug_class,
      source: e.external_doctor ? `outside — ${e.external_doctor}` : "outside",
    })),
    ...others.map((i) => ({
      name: i.medicine_name,
      drugClass: i.drug_class,
      source: OTHER_DOCTOR,
    })),
  ];

  const result = withoutOtherDoctor(
    await checkCombinedList(meds, db),
    new Set(others.map((i) => i.medicine_name)),
  );
  const ackBy = new Map(acks.map((a) => [a.rule_key, a]));
  const withAcks = (list) =>
    list.map((f) => ({
      ...f,
      acknowledged: ackBy.has(f.key),
      acknowledgedReason: ackBy.get(f.key)?.reason || null,
    }));

  const severe = withAcks(result.severe);
  return {
    ...result,
    severe,
    moderate: withAcks(result.moderate),
    // What finalize actually gates on.
    blocking: severe.filter((f) => !f.acknowledged),
  };
}

export async function acknowledge(visitId, { ruleKey: key, reason }, actorId = null, db = pool) {
  const clean = (reason || "").trim();
  if (clean.length < 4) {
    throw Object.assign(new Error("Say why this combination is intended — it goes on the record"), {
      status: 400,
    });
  }
  const current = await checkVisit(visitId, db);
  const finding = [...current.severe, ...current.moderate].find((f) => f.key === key);
  if (!finding) {
    throw Object.assign(new Error("That interaction is not on this prescription any more"), {
      status: 409,
    });
  }
  const consult = await consultKeyToWrite(db, visitId);
  const { rows } = await db.query(
    `INSERT INTO giniflow_interaction_acks (visit_id${consult.column}, rule_key, severity, medicines, reason, acked_by)
     VALUES ($1${consult.value},$2,$3,$4,$5,$6)
     ON CONFLICT (visit_id${consult.column}, rule_key)
       DO UPDATE SET reason = EXCLUDED.reason, acked_by = EXCLUDED.acked_by, acked_at = NOW()
     RETURNING rule_key, reason, acked_at`,
    [visitId, key, finding.severity, finding.medicines, clean, actorId],
  );
  return rows[0];
}

export async function acknowledgeBlocking(visitId, reason, actorId = null, db = pool) {
  const { blocking } = await checkVisit(visitId, db);
  for (const finding of blocking)
    await acknowledge(visitId, { ruleKey: finding.key, reason }, actorId, db);
}

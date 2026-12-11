import "../loadEnv.js";

const arg = (name, fallback) => {
  const found = process.argv.find((a) => a.startsWith(`--${name}=`));
  return found ? Number(found.split("=")[1]) : fallback;
};
const RX_COUNT = arg("rx", 20);
const NOTE_COUNT = arg("notes", 20);

if (!process.argv.includes("--yes")) {
  console.log(
    `Reads ${RX_COUNT} prescriptions and ${NOTE_COUNT} notes with the old and the new model.\n` +
      "Saves nothing. Costs roughly $2-4. Run again with --yes to start.",
  );
  process.exit(0);
}

const PRICES = {
  "claude-sonnet-4-6": { in: 3, out: 15, write: 3.75, read: 0.3 },
  "claude-sonnet-5-5": { in: 2, out: 10, write: 2.5, read: 0.1 },
  "claude-haiku-4-5": { in: 1, out: 5, write: 1.25, read: 0.1 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5, write: 0.125, read: 0.01 },
};

const realFetch = globalThis.fetch;
let spend = 0;
globalThis.fetch = async (url, options) => {
  const resp = await realFetch(url, options);
  if (String(url?.url || url).startsWith("https://api.anthropic.com/") && resp.ok) {
    const { usage, model } = await resp.clone().json();
    const price = Object.entries(PRICES).find(([id]) => model?.startsWith(id))?.[1];
    if (price && usage) {
      spend +=
        ((usage.input_tokens || 0) * price.in +
          (usage.output_tokens || 0) * price.out +
          (usage.cache_creation_input_tokens || 0) * price.write +
          (usage.cache_read_input_tokens || 0) * price.read) /
        1e6;
    }
  }
  return resp;
};

const { default: pool } = await import("../config/db.js");
const { MODELS } = await import("../services/ai/anthropic.js");
const { extractFromFile } = await import("../services/healthray/prescriptionExtractor.js");
const { readPrescriptionNotes } = await import("../services/healthray/parser.js");
const { canonicalMedKey } = await import("../services/medication/normalize.js");
const { SUPABASE_URL, SUPABASE_SERVICE_KEY, STORAGE_BUCKET } = await import("../config/storage.js");

const flat = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9.+-]+/g, "");

const medicines = (r) => r.medications || [];

const FACTS = {
  medicine: (r) => medicines(r).map((m) => canonicalMedKey(m.name)),
  dose: (r) => medicines(r).map((m) => `${canonicalMedKey(m.name)}=${flat(m.dose)}`),
  frequency: (r) => medicines(r).map((m) => `${canonicalMedKey(m.name)}=${flat(m.frequency)}`),
  stopped: (r) => (r.previous_medications || []).map((m) => canonicalMedKey(m.name)),
  diagnosis: (r) =>
    (r.diagnoses || []).filter((d) => d.status !== "Absent").map((d) => flat(d.name)),
  lab: (r) => (r.labs || []).map((l) => `${flat(l.test)}=${flat(l.value)}@${l.date || ""}`),
  followUp: (r) => (r.follow_up?.date ? [r.follow_up.date] : []),
};

const totals = new Map();
const bump = (key, by) => totals.set(key, (totals.get(key) || 0) + by);

async function readWith(tier, model, read) {
  MODELS[tier] = model;
  const before = spend;
  try {
    return (await read()) || { readError: "no result" };
  } catch (e) {
    return { readError: e.message };
  } finally {
    bump(`cost ${model}`, spend - before);
  }
}

async function compare(label, tier, oldModel, newModel, read) {
  const older = await readWith(tier, oldModel, read);
  const newer = await readWith(tier, newModel, read);
  if (older.readError) bump("failed reads, old model", 1);
  if (newer.readError) bump("failed reads, new model", 1);
  if (older.readError || newer.readError) {
    console.log(
      `${label}: not compared (old: ${older.readError || "ok"}; new: ${newer.readError || "ok"})`,
    );
    return;
  }

  const differences = [];
  for (const [fact, listOf] of Object.entries(FACTS)) {
    const a = new Set(listOf(older).filter(Boolean));
    const b = new Set(listOf(newer).filter(Boolean));
    const onlyOld = [...a].filter((x) => !b.has(x));
    const onlyNew = [...b].filter((x) => !a.has(x));
    bump(`${fact}: found by old model`, a.size);
    bump(`${fact}: only in old`, onlyOld.length);
    bump(`${fact}: only in new`, onlyNew.length);
    if (onlyOld.length) differences.push(`  only in old ${fact}: ${onlyOld.join(", ")}`);
    if (onlyNew.length) differences.push(`  only in new ${fact}: ${onlyNew.join(", ")}`);
  }
  console.log(`${label}: ${differences.length ? `\n${differences.join("\n")}` : "same"}`);
}

const { rows: scans } = await pool.query(
  `SELECT id, storage_path FROM documents
    WHERE doc_type = 'prescription' AND source = 'healthray'
      AND COALESCE(storage_path, '') <> ''
    ORDER BY id DESC LIMIT $1`,
  [RX_COUNT],
);
const { rows: notes } = await pool.query(
  `SELECT id, healthray_clinical_notes, appointment_date FROM appointments
    WHERE LENGTH(healthray_clinical_notes) > 200
    ORDER BY id DESC LIMIT $1`,
  [NOTE_COUNT],
);

for (const { id, storage_path } of scans) {
  const resp = await realFetch(
    `${SUPABASE_URL}/storage/v1/object/${STORAGE_BUCKET}/${storage_path}`,
    { headers: { Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` } },
  );
  if (!resp.ok) {
    console.log(`document ${id}: file not available (${resp.status})`);
    continue;
  }
  const buffer = Buffer.from(await resp.arrayBuffer());
  await compare(`document ${id}`, "sonnet", "claude-sonnet-4-6", "claude-sonnet-5-5", () =>
    extractFromFile(buffer.toString("base64"), buffer),
  );
}

for (const { id, healthray_clinical_notes, appointment_date } of notes) {
  await compare(`note ${id}`, "haiku", "claude-haiku-4-5", "claude-haiku-5-5", async () => {
    const { parsed } = await readPrescriptionNotes(
      healthray_clinical_notes,
      String(appointment_date).slice(0, 10),
    );
    return parsed;
  });
}

console.log("\nTotals");
for (const [key, value] of totals) {
  console.log(`  ${key}: ${key.startsWith("cost") ? `$${value.toFixed(3)}` : value}`);
}
await pool.end();
process.exit(0);

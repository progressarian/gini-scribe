import * as XLSX from "xlsx";
import { withCrmContext } from "./db.js";
import { DOCTOR_PRIORITY_VALUES } from "../../shared/crmVocab.js";
import { ASSIGNABLE_ROLES, ASSIGNING_ROLES, resolveAssignee } from "./assignees.js";

// The doctor import wizard (brief §10). Deliberately not a script for one CSV:
// Virender's transcribed list is the first file through it, and every later
// list — a conference delegate sheet, a competitor's referral panel — goes
// through the same four steps.
//
//   upload  -> rows land in crm.import_rows exactly as given
//   map     -> the operator says which column means what
//   preview -> every row resolved, deduped and flagged, nothing written
//   commit  -> only then does crm.doctors change
//
// The raw row is kept forever alongside the interpreted one, so a bad mapping
// is re-runnable without going back to the file.

// What a column can mean. `aliases` are matched case- and space-insensitively
// against the header so the common shapes need no mapping at all.
export const IMPORT_FIELDS = [
  { key: "doctor_id", label: "Doctor ID", aliases: ["doctorid", "id"] },
  {
    key: "assigned_to",
    label: "Assigned to",
    aliases: ["assignedto", "assignee", "owner", "rep", "executive", "assigned"],
  },
  {
    key: "full_name",
    label: "Doctor name",
    required: true,
    aliases: ["name", "doctor", "doctorname", "drname", "fullname"],
  },
  {
    key: "specialty",
    label: "Specialty",
    aliases: [
      "speciality",
      "dept",
      "department",
      "field",
      "divisionspeciality",
      "divisionspecialty",
    ],
  },
  { key: "sub_specialty", label: "Sub-specialty", aliases: ["subspeciality", "subspecialty"] },
  {
    key: "qualifications",
    label: "Qualifications",
    aliases: ["qualification", "degree", "degrees", "qualificationnotes", "qualifications"],
  },
  {
    key: "clinic_name",
    label: "Clinic / hospital",
    aliases: ["clinic", "hospital", "practice", "clinichospital", "clinicname", "hospitalname"],
  },
  {
    key: "mobile",
    label: "Mobile",
    aliases: [
      "phone",
      "mobileno",
      "mobilenumber",
      "phonenumber",
      "contact",
      "contactnumber",
      "cell",
      "number",
    ],
  },
  { key: "whatsapp", label: "WhatsApp", aliases: ["whatsappno", "wa"] },
  { key: "email", label: "Email", aliases: ["mail", "emailid"] },
  // "Area/Patch" on a field-sales sheet is the rep's patch, which is not always
  // one of the seeded territories. It maps to the free-text area either way, and
  // territory resolution matches it only when a real territory shares the name.
  { key: "area", label: "Area", aliases: ["locality", "location", "sector", "areapatch", "patch"] },
  {
    key: "address_line",
    label: "Address",
    aliases: ["clinicaddress", "address", "addressline", "street"],
  },
  { key: "city", label: "City", aliases: ["town"] },
  { key: "district", label: "District" },
  { key: "state", label: "State" },
  { key: "pin_code", label: "PIN", aliases: ["pin", "pincode", "postalcode", "zip"] },
  { key: "territory", label: "Territory", aliases: ["zone", "patch"] },
  { key: "priority", label: "Priority (A/B/C)", aliases: ["abc", "grade", "band", "category"] },
  {
    key: "notes",
    label: "Notes",
    aliases: [
      "note",
      "remark",
      "remarks",
      "comment",
      "comments",
      "intelligence",
      "othernotes",
      "otherdetails",
    ],
  },
  {
    key: "transcription_confidence",
    label: "Transcription confidence",
    aliases: ["confidence", "certainty", "transcriptionconfidence", "accuracy"],
  },
];

// A field-sales patch is not always a territory. These are the mappings a
// human has confirmed; anything not listed resolves only if it matches a
// territory name outright, so an unknown patch stays unassigned rather than
// being guessed into the wrong rep's list.
export const TERRITORY_ALIASES = {
  "mohali sohana": "Mohali",
  "chandigarh trade": "Chandigarh",
  // Every row in this patch names a Panchkula landmark — sector numbering,
  // Paras, Alchemist, Civil Hospital — and none names a Zirakpur one
  // (Dhakoli, VIP Road, Baltana). It is a Panchkula patch with Zirakpur in
  // the label, not a mixed one.
  "panchkula zirakpur": "Panchkula",
};

// Division codes from a field-force sheet are segmentation, not clinical
// vocabulary. Pedia_1/Pedia_2 are two halves of one speciality.
export const SPECIALTY_ALIASES = {
  pedia_1: "Pediatrics",
  pedia_2: "Pediatrics",
  pedia1: "Pediatrics",
  pedia2: "Pediatrics",
};

const FIELD_KEYS = new Set(IMPORT_FIELDS.map((f) => f.key));
const norm = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
const clean = (v) => {
  const t = String(v ?? "").trim();
  return t === "" ? null : t;
};

/** Best-guess mapping from header text, so a well-formed file needs no work. */
export function suggestMapping(headers) {
  const mapping = {};
  const taken = new Set();
  for (const header of headers) {
    const h = norm(header);
    if (!h) continue;
    const hit = IMPORT_FIELDS.find(
      (f) =>
        !taken.has(f.key) &&
        (norm(f.key) === h || norm(f.label) === h || (f.aliases || []).includes(h)),
    );
    if (hit) {
      mapping[header] = hit.key;
      taken.add(hit.key);
    }
  }
  return mapping;
}

/** Parse an uploaded CSV or Excel buffer into headers + raw row objects. */
export function parseSheet(buffer, fileName = "") {
  const wb = XLSX.read(buffer, { type: "buffer", raw: false, cellDates: false });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) throw new Error("That file has no readable sheet");
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: "", raw: false });
  const headers = Object.keys(rows[0] || {});
  if (headers.length === 0) throw new Error("That file has no header row");
  return { headers, rows, fileName };
}

// "check spelling", "Check - area unclear", "CHECK" — the transcriber's way of
// saying the doctor is real but a detail might not be. Anything else (high,
// medium, confident) is taken at face value.
export function needsVerification(confidence) {
  return /^\s*check\b/i.test(String(confidence ?? ""));
}

function normalisePriority(v) {
  const t = clean(v);
  if (!t) return "unclassified";
  const first = t.trim()[0].toUpperCase();
  if (["A", "B", "C"].includes(first)) return first;
  return DOCTOR_PRIORITY_VALUES.includes(t) ? t : "unclassified";
}

/** The territory a patch resolves to, or null if it resolves to none. */
export function resolveTerritoryName(value) {
  const raw = clean(value);
  if (!raw) return null;
  return TERRITORY_ALIASES[raw.trim().toLowerCase()] ?? raw;
}

function normaliseSpecialty(v) {
  const t = clean(v);
  if (!t) return null;
  return SPECIALTY_ALIASES[t.trim().toLowerCase()] ?? t;
}

/** Apply a mapping to one raw row, returning the shape crm.doctors wants. */
export function interpretRow(raw, mapping) {
  const out = {};
  for (const [header, field] of Object.entries(mapping || {})) {
    if (!FIELD_KEYS.has(field)) continue;
    out[field] = clean(raw[header]);
  }
  out.priority = normalisePriority(out.priority);
  out.specialty = normaliseSpecialty(out.specialty);
  out.needs_verification = needsVerification(out.transcription_confidence);
  out.verification_note = out.needs_verification ? out.transcription_confidence : null;
  return out;
}

export function rowErrors(interpreted) {
  const errs = [];
  if (!interpreted.full_name) errs.push("Doctor name is required");
  if (interpreted.mobile && !/\d/.test(interpreted.mobile)) errs.push("Mobile has no digits");
  if (interpreted.pin_code && !/^\d{6}$/.test(interpreted.pin_code))
    errs.push("PIN should be 6 digits");
  return errs;
}

export async function createBatch(crmUser, { fileName, headers, rows, mapping }) {
  return withCrmContext(crmUser, async (sql) => {
    const { rows: hos } = await sql("SELECT id FROM crm.hospitals WHERE code = 'GACH'");
    const hospitalId = hos[0]?.id;

    const { rows: created } = await sql(
      `INSERT INTO crm.import_batches
         (hospital_id, uploaded_by, file_name, column_mapping, status, total_rows, headers)
       VALUES ($1, $2, $3, $4, 'previewing', $5, $6)
       RETURNING id`,
      [
        hospitalId,
        crmUser.id,
        fileName,
        JSON.stringify(mapping),
        rows.length,
        JSON.stringify(headers || Object.keys(rows[0] || {})),
      ],
    );
    const batchId = created[0].id;

    // Multi-row inserts, not one statement per row. A 528-row list meant 528
    // sequential round trips to the Supabase pooler, which took long enough for
    // the connection to be torn out from under it (EADDRNOTAVAIL) — the 47-row
    // first file was small enough to hide that. Chunked, the same list is a
    // handful of statements.
    const CHUNK = 100;
    for (let start = 0; start < rows.length; start += CHUNK) {
      const slice = rows.slice(start, start + CHUNK);
      const values = [];
      const params = [];
      slice.forEach((raw, i) => {
        const interpreted = interpretRow(raw, mapping);
        const b = params.length;
        // +2: spreadsheet rows are 1-based and row 1 is the header
        params.push(
          batchId,
          start + i + 2,
          JSON.stringify(raw),
          JSON.stringify(interpreted),
          interpreted.mobile,
          rowErrors(interpreted).join("; ") || null,
        );
        values.push(
          `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, crm.normalize_phone($${b + 5}), 'pending', $${b + 6})`,
        );
      });
      await sql(
        `INSERT INTO crm.import_rows
           (batch_id, row_number, raw, normalized, mobile_e164, status, error_message)
         VALUES ${values.join(", ")}`,
        params,
      );
    }
    return { batchId, headers, totalRows: rows.length };
  });
}

/**
 * Resolve every row against the existing universe and against its own file.
 * Writes nothing.
 *
 * Two dedup rules, and they are not equally strong. A matching normalised
 * mobile is the same doctor — the brief's canonical identity — so those rows
 * are marked `duplicate` and skipped by default. A matching name in the same
 * territory is only a *suspicion*: "Dr Sharma, Mohali" is not rare. Those are
 * marked `possible_duplicate` for a human to judge, and import unless
 * explicitly skipped.
 */
export async function previewBatch(crmUser, batchId) {
  return withCrmContext(crmUser, async (sql) => {
    const { rows: batches } = await sql(
      `SELECT id, file_name, column_mapping, total_rows, status
         FROM crm.import_batches WHERE id = $1`,
      [batchId],
    );
    if (!batches[0]) throw new Error("Import not found");

    const { rows } = await sql(
      `SELECT row_number, raw, normalized, mobile_e164, error_message
         FROM crm.import_rows WHERE batch_id = $1 ORDER BY row_number`,
      [batchId],
    );

    const { rows: existing } = await sql(
      `SELECT d.id, d.full_name, d.mobile_e164, d.area, t.name AS territory
         FROM crm.doctors d
         LEFT JOIN crm.territories t ON t.id = d.territory_id
        WHERE d.deleted_at IS NULL`,
    );

    const byMobile = new Map();
    const byNameTerritory = new Map();
    const byId = new Map();
    const nameMatches = new Map();
    const nameKey = (name, territory) => `${norm(name)}::${norm(territory)}`;
    for (const d of existing) {
      if (d.mobile_e164) byMobile.set(d.mobile_e164, d);
      const key = nameKey(d.full_name, d.territory || d.area);
      byNameTerritory.set(key, d);
      nameMatches.set(key, [...(nameMatches.get(key) || []), d]);
      byId.set(d.id, d);
    }

    const canAssign = ASSIGNING_ROLES.includes(crmUser.role);
    const { rows: users } = canAssign
      ? await sql(
          `SELECT id, full_name, role FROM crm.users WHERE is_active AND deleted_at IS NULL`,
        )
      : { rows: [] };
    const staff = users.filter((u) => ASSIGNABLE_ROLES.includes(u.role));
    const others = users.filter((u) => !ASSIGNABLE_ROLES.includes(u.role));
    const usersById = new Map(users.map((u) => [u.id, u]));
    const { rows: openAssignments } = await sql(
      `SELECT doctor_id, executive_id FROM crm.doctor_assignments WHERE effective_to IS NULL`,
    );
    const ownerOf = new Map(openAssignments.map((a) => [a.doctor_id, a.executive_id]));
    const seenDoctor = new Map();

    // A number that appears against two different doctors in one list is not a
    // personal mobile — it is the clinic's line. Treating it as identity would
    // silently drop real doctors as duplicates, which is exactly what happened
    // to three consecutive Kalanwali entries. Counted first, so classification
    // below can tell a shared line from a genuine repeat.
    //
    // The distinction that matters is the NAME. Two different doctors on one
    // number is a clinic line; the SAME doctor on one number is one person
    // listed twice under two patches — "KANWALJIT SINGH" appears under both
    // Kharar and Zirakpur on the same number. Counting distinct names per
    // number separates the two cases.
    const mobileCounts = new Map();
    const mobileNames = new Map();
    for (const r of rows) {
      if (!r.mobile_e164) continue;
      mobileCounts.set(r.mobile_e164, (mobileCounts.get(r.mobile_e164) || 0) + 1);
      const names = mobileNames.get(r.mobile_e164) ?? new Set();
      names.add(norm(r.normalized?.full_name));
      mobileNames.set(r.mobile_e164, names);
    }

    const seenMobile = new Map();
    const seenName = new Map();
    const out = [];

    for (const r of rows) {
      const v = r.normalized || {};
      const errors = r.error_message ? r.error_message.split("; ") : [];
      const flags = [];
      let status = "create";
      let matched = null;

      const sameNumber = r.mobile_e164 && mobileCounts.get(r.mobile_e164) > 1;
      const shared = sameNumber && (mobileNames.get(r.mobile_e164)?.size ?? 0) > 1;
      if (shared) {
        // Move it off `mobile` so it is not treated as identity: no unique-index
        // collision, no false merge, and the number is still reachable.
        v.clinic_phone = v.mobile;
        v.mobile = null;
        flags.push(
          `Shared with ${mobileCounts.get(r.mobile_e164) - 1} other doctor(s) in this file — recorded as a clinic line, not a personal mobile`,
        );
      }

      let assignment = null;
      if (!errors.length && (v.doctor_id || v.assigned_to)) {
        assignment = classifyAssignment({
          v,
          row: r,
          shared,
          canAssign,
          byId,
          byMobile,
          nameMatches,
          key: nameKey(v.full_name, v.territory || v.area),
          seenDoctor,
          seenMobile,
          staff,
          others,
          ownerOf,
        });
        status = assignment.status;
        matched = assignment.doctor;
        flags.push(...assignment.flags);
      }

      if (assignment) {
        if (r.mobile_e164 && !seenMobile.has(r.mobile_e164)) {
          seenMobile.set(r.mobile_e164, r.row_number);
        }
      } else if (errors.length) {
        status = "error";
      } else if (shared) {
        // Distinct doctors who happen to share a clinic line.
        status = "create";
      } else if (r.mobile_e164 && byMobile.has(r.mobile_e164)) {
        status = "duplicate";
        matched = byMobile.get(r.mobile_e164);
        flags.push("Same mobile as an existing doctor");
      } else if (r.mobile_e164 && seenMobile.has(r.mobile_e164)) {
        status = "duplicate";
        flags.push(`Same mobile as row ${seenMobile.get(r.mobile_e164)} in this file`);
      } else {
        const key = nameKey(v.full_name, v.territory || v.area);
        if (byNameTerritory.has(key)) {
          status = "possible_duplicate";
          matched = byNameTerritory.get(key);
          flags.push("Same name and territory as an existing doctor");
        } else if (seenName.has(key)) {
          status = "possible_duplicate";
          flags.push(`Same name and territory as row ${seenName.get(key)} in this file`);
        }
        seenName.set(key, r.row_number);
      }

      if (!assignment && r.mobile_e164 && !seenMobile.has(r.mobile_e164)) {
        seenMobile.set(r.mobile_e164, r.row_number);
      }
      if (!r.mobile_e164 && (status === "create" || status === "possible_duplicate"))
        flags.push("No mobile — imports as a skeleton record");
      if (v.needs_verification) {
        flags.push(`Transcription uncertain: ${v.verification_note}`);
      } else if (
        v.transcription_confidence &&
        !/^(high|confident|certain)$/i.test(v.transcription_confidence.trim())
      ) {
        // Not a "check", so it does not set needs_verification — but a note the
        // transcriber bothered to write is not nothing, and the operator should
        // see it while deciding.
        flags.push(`Note from transcriber: ${v.transcription_confidence}`);
      }

      out.push({
        row_number: r.row_number,
        raw: r.raw,
        values: v,
        resolved_territory: resolveTerritoryName(v.territory || v.area),
        status,
        flags,
        errors,
        matched_doctor: matched ? { id: matched.id, full_name: matched.full_name } : null,
        doctor_match: assignment?.doctor_match ?? null,
        assignee_typed: v.assigned_to ?? null,
        assignee: assignment?.assignee
          ? { id: assignment.assignee.id, full_name: assignment.assignee.full_name }
          : null,
        assignee_note: assignment?.note ?? null,
        fail_reason: assignment?.reason ?? null,
        suggestion: assignment?.suggestion
          ? { id: assignment.suggestion.id, full_name: assignment.suggestion.full_name }
          : null,
        current_owner:
          matched && usersById.get(ownerOf.get(matched.id))
            ? {
                id: ownerOf.get(matched.id),
                full_name: usersById.get(ownerOf.get(matched.id)).full_name,
              }
            : null,
      });
    }

    const counts = out.reduce((a, r) => ({ ...a, [r.status]: (a[r.status] || 0) + 1 }), {});
    return { batch: batches[0], rows: out, counts };
  });
}

function classifyAssignment(ctx) {
  const { v, row, shared, canAssign, byId, byMobile, nameMatches, key, seenDoctor, seenMobile } =
    ctx;
  const fail = (reason, doctor = null, doctor_match = null, extra = {}) => ({
    status: "failed",
    reason,
    doctor,
    doctor_match,
    flags: [],
    ...extra,
  });

  if (!canAssign) return fail("Only an admin or the head of growth can assign doctors");

  let doctor = null;
  let doctor_match = null;
  const flags = [];
  if (v.doctor_id) {
    doctor = byId.get(v.doctor_id) ?? null;
    if (!doctor) return fail("Doctor ID not found — it may have been removed");
    doctor_match = "id";
  } else if (!shared && row.mobile_e164 && byMobile.has(row.mobile_e164)) {
    doctor = byMobile.get(row.mobile_e164);
    doctor_match = "mobile";
  } else {
    const named = nameMatches.get(key) || [];
    if (named.length > 1) {
      return fail(
        `${named.length} doctors named ${v.full_name} in ${v.territory || v.area || "this area"} — add the mobile or Doctor ID`,
      );
    }
    if (named.length === 1) {
      doctor = named[0];
      doctor_match = "name";
      flags.push("Matched an existing doctor by name — check");
    } else {
      doctor_match = "new";
    }
  }

  if (doctor) {
    if (seenDoctor.has(doctor.id)) {
      return fail(`Same doctor as row ${seenDoctor.get(doctor.id)}`, null, null);
    }
    seenDoctor.set(doctor.id, row.row_number);
  } else if (row.mobile_e164 && !shared && seenMobile.has(row.mobile_e164)) {
    return fail(`Same doctor as row ${seenMobile.get(row.mobile_e164)}`);
  }

  if (!v.assigned_to) {
    return doctor
      ? { status: "unchanged", doctor, doctor_match, flags }
      : { status: "create", doctor: null, doctor_match, flags };
  }

  const who = resolveAssignee(v.assigned_to, ctx.staff, ctx.others);
  if (who.status !== "matched") {
    return fail(who.reason, doctor, doctor_match, { flags, suggestion: who.suggestion });
  }
  if (who.note) flags.push(`${who.note}: ${v.assigned_to} → ${who.assignee.full_name}`);
  const status = !doctor
    ? "create"
    : ctx.ownerOf.get(doctor.id) === who.assignee.id
      ? "unchanged"
      : "assign";
  return { status, doctor, doctor_match, flags, assignee: who.assignee, note: who.note };
}

const CREATABLE = new Set(["create", "possible_duplicate"]);

/**
 * Write the approved rows. `skipRows` is the set of row numbers the operator
 * chose to leave out; hard duplicates and errored rows are never written.
 */
export async function commitBatch(crmUser, batchId, skipRows = [], options = {}) {
  const preview = await previewBatch(crmUser, batchId);
  const skip = new Set(skipRows.map(Number));
  // Import only the rows inside a named set of territories, leaving the rest
  // staged. A list can cover more ground than the hospital does, and the
  // out-of-catchment rows are not wrong — just not wanted yet. They keep their
  // `pending` status so a later run can pick them up without re-uploading.
  const only = options.onlyTerritories?.length
    ? new Set(options.onlyTerritories.map((t) => norm(t)))
    : null;
  let heldOut = 0;

  return withCrmContext(crmUser, async (sql) => {
    const { rows: hos } = await sql("SELECT id FROM crm.hospitals WHERE code = 'GACH'");
    const hospitalId = hos[0]?.id;
    const { rows: terr } = await sql(
      "SELECT id, name FROM crm.territories WHERE deleted_at IS NULL",
    );
    const territoryId = (name) => terr.find((t) => norm(t.name) === norm(name))?.id ?? null;

    let created = 0;
    let skipped = 0;
    let errored = 0;

    for (const row of preview.rows) {
      if (row.status === "error") {
        errored++;
        await sql("UPDATE crm.import_rows SET status='error' WHERE batch_id=$1 AND row_number=$2", [
          batchId,
          row.row_number,
        ]);
        continue;
      }
      if (only && !only.has(norm(row.resolved_territory))) {
        heldOut++;
        continue; // left `pending`, deliberately
      }
      if (!CREATABLE.has(row.status) || skip.has(row.row_number)) {
        skipped++;
        await sql(
          `UPDATE crm.import_rows SET status='skipped_duplicate', matched_doctor_id=$3
             WHERE batch_id=$1 AND row_number=$2`,
          [batchId, row.row_number, row.matched_doctor?.id ?? null],
        );
        continue;
      }

      const v = row.values;
      const { rows: ins } = await sql(
        `INSERT INTO crm.doctors
           (hospital_id, full_name, specialty, sub_specialty, qualifications, clinic_name,
            mobile, clinic_phone, whatsapp, email, area, address_line, city, district, state, pin_code,
            territory_id, priority, notes, needs_verification, verification_note,
            import_batch_id, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
         RETURNING id`,
        [
          hospitalId,
          v.full_name,
          v.specialty,
          v.sub_specialty,
          v.qualifications,
          v.clinic_name,
          v.mobile,
          v.clinic_phone,
          v.whatsapp,
          v.email,
          v.area,
          v.address_line,
          v.city,
          v.district,
          v.state,
          v.pin_code,
          territoryId(resolveTerritoryName(v.territory || v.area)),
          v.priority,
          v.notes,
          v.needs_verification,
          v.verification_note,
          batchId,
          crmUser.id,
        ],
      );
      created++;
      await sql(
        `UPDATE crm.import_rows SET status='created', matched_doctor_id=$3
           WHERE batch_id=$1 AND row_number=$2`,
        [batchId, row.row_number, ins[0].id],
      );
    }

    // A partially imported batch stays `previewing`: rows are still pending and
    // the file is not finished with.
    await sql(
      `UPDATE crm.import_batches
          SET status=$5, created_count=$2, skipped_count=$3, error_count=$4,
              completed_at=CASE WHEN $5='completed' THEN now() ELSE NULL END
        WHERE id=$1`,
      [batchId, created, skipped, errored, heldOut > 0 ? "previewing" : "completed"],
    );
    return { created, skipped, errored, heldOut };
  });
}

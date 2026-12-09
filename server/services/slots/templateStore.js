import pool from "../../config/db.js";
import { hasCapFields } from "../../../shared/slotCapacity.js";
import { slotCapsReady } from "./readiness.js";

export const templatesEnabled = () =>
  String(process.env.SLOT_TEMPLATES || "on").toLowerCase() !== "off";

export async function activeTemplates(doctorIds, dateISO, { client = pool } = {}) {
  const found = new Map();
  if (!templatesEnabled() || !doctorIds.length) return found;
  const { rows } = await client.query(
    `SELECT DISTINCT ON (t.doctor_id) t.id, t.doctor_id, t.effective_from::text, t.partial_last,
            COALESCE((to_jsonb(t) ->> 'clears')::boolean, FALSE) AS clears
       FROM doctor_slot_templates t
      WHERE t.doctor_id = ANY($1::int[]) AND t.status = 'active' AND t.effective_from <= $2::date
      ORDER BY t.doctor_id, t.effective_from DESC`,
    [doctorIds, dateISO],
  );
  for (const t of await withRules(
    client,
    rows.filter((r) => !r.clears),
  ))
    found.set(t.doctorId, t);
  return found;
}

export async function templatesOnDates(doctorIds, dates, { client = pool } = {}) {
  const found = new Map(dates.map((d) => [d, new Map()]));
  if (!templatesEnabled() || !doctorIds.length || !dates.length) return found;
  const last = dates.reduce((a, b) => (b > a ? b : a));
  const { rows } = await client.query(
    `SELECT t.id, t.doctor_id, t.effective_from::text, t.partial_last,
            COALESCE((to_jsonb(t) ->> 'clears')::boolean, FALSE) AS clears
       FROM doctor_slot_templates t
      WHERE t.doctor_id = ANY($1::int[]) AND t.status = 'active' AND t.effective_from <= $2::date
      ORDER BY t.doctor_id, t.effective_from DESC`,
    [doctorIds, last],
  );
  const picks = new Map();
  for (const date of dates)
    for (const id of doctorIds) {
      const v = rows.find((r) => r.doctor_id === id && r.effective_from <= date);
      if (v && !v.clears) picks.set(`${date}|${id}`, v);
    }
  const used = [...new Map([...picks.values()].map((v) => [v.id, v])).values()];
  const rules = new Map((await withRules(client, used)).map((t) => [t.id, t]));
  for (const [key, v] of picks) {
    const [date, id] = key.split("|");
    found.get(date).set(Number(id), rules.get(v.id));
  }
  return found;
}

async function withRules(client, rows) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const withSlotCaps = await slotCapsReady(client);
  const [hours, breaks, slotCaps] = await Promise.all([
    client.query(
      `SELECT template_id, weekday, start_time::text AS start, end_time::text AS end, slot_minutes,
              (to_jsonb(h) ->> 'cap_new')::int AS cap_new,
              (to_jsonb(h) ->> 'cap_followup')::int AS cap_followup,
              (to_jsonb(h) ->> 'cap_walkin')::int AS cap_walkin,
              (to_jsonb(h) ->> 'cap_within3')::int AS cap_within3
         FROM doctor_slot_template_hours h WHERE template_id = ANY($1::int[])
        ORDER BY weekday, start_time`,
      [ids],
    ),
    client.query(
      `SELECT template_id, weekday, name, start_time::text AS start, end_time::text AS end
         FROM doctor_slot_template_breaks WHERE template_id = ANY($1::int[])
        ORDER BY start_time, id`,
      [ids],
    ),
    withSlotCaps
      ? client.query(
          `SELECT template_id, weekday, slot_start::text AS start, cap_new, cap_followup,
                  cap_walkin, cap_within3
             FROM doctor_slot_template_slot_caps WHERE template_id = ANY($1::int[])
            ORDER BY weekday, slot_start`,
          [ids],
        )
      : { rows: [] },
  ]);
  const caps = (r) => ({
    capNew: r.cap_new,
    capFollowup: r.cap_followup,
    capWalkin: r.cap_walkin,
    capWithin3: r.cap_within3,
  });
  const hhmm = (t) => String(t).slice(0, 5);
  return rows.map((r) => ({
    id: r.id,
    doctorId: r.doctor_id,
    effectiveFrom: r.effective_from,
    partialLast: r.partial_last,
    hours: hours.rows
      .filter((h) => h.template_id === r.id)
      .map((h) => ({
        weekday: h.weekday,
        start: hhmm(h.start),
        end: hhmm(h.end),
        slotMinutes: h.slot_minutes,
        ...(hasCapFields(caps(h)) ? caps(h) : {}),
      })),
    breaks: breaks.rows
      .filter((b) => b.template_id === r.id)
      .map((b) => ({ weekday: b.weekday, name: b.name, start: hhmm(b.start), end: hhmm(b.end) })),
    slotCaps: slotCaps.rows
      .filter((c) => c.template_id === r.id)
      .map((c) => ({ weekday: c.weekday, start: hhmm(c.start), ...caps(c) })),
  }));
}

export async function templateVersions(doctorId, { client = pool } = {}) {
  const { rows } = await client.query(
    `SELECT t.id, t.doctor_id, t.effective_from::text, t.partial_last, t.status, t.note,
            COALESCE((to_jsonb(t) ->> 'clears')::boolean, FALSE) AS clears,
            t.created_at, t.withdrawn_at, c.name AS created_by_name, w.name AS withdrawn_by_name
       FROM doctor_slot_templates t
       LEFT JOIN doctors c ON c.id = t.created_by
       LEFT JOIN doctors w ON w.id = t.withdrawn_by
      WHERE t.doctor_id = $1
      ORDER BY t.effective_from DESC, t.created_at DESC`,
    [doctorId],
  );
  const rules = new Map((await withRules(client, rows)).map((t) => [t.id, t]));
  return rows.map((r) => ({
    ...rules.get(r.id),
    clears: r.clears,
    status: r.status,
    note: r.note,
    createdAt: r.created_at,
    createdBy: r.created_by_name,
    withdrawnAt: r.withdrawn_at,
    withdrawnBy: r.withdrawn_by_name,
  }));
}

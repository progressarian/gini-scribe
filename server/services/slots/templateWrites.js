import { validateTemplate } from "../../../shared/slotTemplates.js";
import { hasCapFields } from "../../../shared/slotCapacity.js";
import { appCapsReady, columnReady, slotCapsReady } from "./readiness.js";

export const clearsReady = columnReady("doctor_slot_templates", "clears");
export const within3CapReady = columnReady("doctor_slot_template_hours", "cap_within3");

const notReady = () =>
  Object.assign(
    new Error(
      "Within 3 days and per-slot limits need a database update first. Ask an administrator to run the slot migration.",
    ),
    { status: 409 },
  );

export const istToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export async function insertTemplateVersion(
  client,
  doctorId,
  template,
  { effectiveFrom, note, actorId },
) {
  await client.query(
    `UPDATE doctor_slot_templates
        SET status = 'withdrawn', withdrawn_at = NOW(), withdrawn_by = $3
      WHERE doctor_id = $1 AND effective_from = $2::date AND status = 'active'`,
    [doctorId, effectiveFrom, actorId],
  );
  const { rows } = await client
    .query(
      `INSERT INTO doctor_slot_templates (doctor_id, effective_from, partial_last, note, created_by)
       VALUES ($1, $2::date, $3, $4, $5) RETURNING id`,
      [doctorId, effectiveFrom, template.partialLast || "drop", note, actorId],
    )
    .catch((e) => {
      if (e.code === "23505")
        throw Object.assign(
          new Error("Someone else saved this schedule at the same moment. Reload and try again."),
          { status: 409 },
        );
      throw e;
    });
  const id = rows[0].id;
  const slotCaps = template.slotCaps || [];
  const within3 = template.hours.some((h) => h.capWithin3 != null);
  const app = [...template.hours, ...slotCaps].some((r) => r.capApp != null);
  if (within3 && !(await within3CapReady(client))) throw notReady();
  if (app && !(await appCapsReady(client))) throw notReady();
  if (slotCaps.length && !(await slotCapsReady(client))) throw notReady();
  await client.query(
    template.hours.some(hasCapFields)
      ? `INSERT INTO doctor_slot_template_hours
           (template_id, weekday, start_time, end_time, slot_minutes, cap_new, cap_followup, cap_walkin
            ${within3 ? ", cap_within3" : ""}${app ? ", cap_app" : ""})
         SELECT $1, x.weekday, x.start::time, x."end"::time, x."slotMinutes",
                x."capNew", x."capFollowup", x."capWalkin" ${within3 ? ', x."capWithin3"' : ""}
                ${app ? ', x."capApp"' : ""}
           FROM jsonb_to_recordset($2::jsonb) AS x(weekday int, start text, "end" text,
                "slotMinutes" int, "capNew" int, "capFollowup" int, "capWalkin" int, "capWithin3" int,
                "capApp" int)`
      : `INSERT INTO doctor_slot_template_hours (template_id, weekday, start_time, end_time, slot_minutes)
         SELECT $1, x.weekday, x.start::time, x."end"::time, x."slotMinutes"
           FROM jsonb_to_recordset($2::jsonb) AS x(weekday int, start text, "end" text, "slotMinutes" int)`,
    [id, JSON.stringify(template.hours)],
  );
  if (slotCaps.length)
    await client.query(
      `INSERT INTO doctor_slot_template_slot_caps
         (template_id, weekday, slot_start, cap_new, cap_followup, cap_walkin, cap_within3
          ${app ? ", cap_app" : ""})
       SELECT $1, x.weekday, x.start::time, x."capNew", x."capFollowup", x."capWalkin", x."capWithin3"
              ${app ? ', x."capApp"' : ""}
         FROM jsonb_to_recordset($2::jsonb) AS x(weekday int, start text, "capNew" int,
              "capFollowup" int, "capWalkin" int, "capWithin3" int, "capApp" int)`,
      [id, JSON.stringify(slotCaps)],
    );
  await client.query(
    `INSERT INTO doctor_slot_template_breaks (template_id, weekday, name, start_time, end_time)
     SELECT $1, x.weekday, x.name, x.start::time, x."end"::time
       FROM jsonb_to_recordset($2::jsonb) AS x(weekday int, name text, start text, "end" text)`,
    [id, JSON.stringify(template.breaks || [])],
  );
  return id;
}

export async function laterVersions(doctorIds, from, through = null, { client }) {
  const { rows } = await client.query(
    `SELECT id, doctor_id, effective_from::text,
            COALESCE((to_jsonb(t) ->> 'clears')::boolean, FALSE) AS clears
       FROM doctor_slot_templates t
      WHERE doctor_id = ANY($1::int[]) AND status = 'active' AND effective_from > $2::date
        AND ($3::date IS NULL OR effective_from <= $3::date)
      ORDER BY effective_from`,
    [doctorIds, from, through],
  );
  return rows;
}

export async function withdrawLaterVersions(client, doctorId, from, through, actorId) {
  const { rows } = await client.query(
    `UPDATE doctor_slot_templates
        SET status = 'withdrawn', withdrawn_at = NOW(), withdrawn_by = $4
      WHERE doctor_id = $1 AND status = 'active' AND effective_from > $2::date
        AND ($3::date IS NULL OR effective_from <= $3::date)
      RETURNING id`,
    [doctorId, from, through, actorId],
  );
  return rows.length;
}

export const templateErrors = (template) => {
  const errors = validateTemplate(template);
  return errors.length
    ? Object.assign(new Error(errors[0].message), { status: 400, errors })
    : null;
};

export async function withdrawFutureVersion(client, doctorId, templateId, actorId) {
  const { rows } = await client.query(
    `UPDATE doctor_slot_templates
        SET status = 'withdrawn', withdrawn_at = NOW(), withdrawn_by = $3
      WHERE id = $1 AND doctor_id = $2 AND status = 'active' AND effective_from > $4::date
      RETURNING id`,
    [templateId, doctorId, actorId, istToday()],
  );
  if (!rows.length)
    throw Object.assign(
      new Error("Only a schedule that has not started yet can be withdrawn. Reload and try again."),
      { status: 409 },
    );
  return rows[0].id;
}

export const insertClearVersion = (client, doctorId, effectiveFrom, note, actorId) =>
  client.query(
    `INSERT INTO doctor_slot_templates (doctor_id, effective_from, clears, note, created_by)
     VALUES ($1, $2::date, TRUE, $3, $4)`,
    [doctorId, effectiveFrom, note, actorId],
  );

export async function clearScheduleFrom(client, doctorId, { effectiveFrom, actorId }) {
  const withdrawn = await client.query(
    `UPDATE doctor_slot_templates
        SET status = 'withdrawn', withdrawn_at = NOW(), withdrawn_by = $3
      WHERE doctor_id = $1 AND status = 'active' AND effective_from >= $2::date
      RETURNING clears`,
    [doctorId, effectiveFrom, actorId],
  );
  const before = await client.query(
    `SELECT clears FROM doctor_slot_templates
      WHERE doctor_id = $1 AND status = 'active' AND effective_from < $2::date
      ORDER BY effective_from DESC LIMIT 1`,
    [doctorId, effectiveFrom],
  );
  const stillScheduled = before.rows[0] && !before.rows[0].clears;
  const withdrewSchedule = withdrawn.rows.some((r) => !r.clears);
  if (!stillScheduled && !withdrewSchedule)
    throw Object.assign(new Error("There is no schedule to clear from that date."), {
      status: 409,
    });
  if (stillScheduled)
    await insertClearVersion(client, doctorId, effectiveFrom, "Schedule cleared", actorId);
  return { withdrawn: withdrawn.rows.filter((r) => !r.clears).length, cleared: true };
}

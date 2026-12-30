import { z } from "zod";

const istToday = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);

const isRealDay = (day) => {
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day);
};

const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "must be a valid date")
  .refine(isRealDay, { message: "must be a valid date" });
const pastDay = isoDay.refine((day) => day <= istToday(), { message: "can't be in the future" });
const id = z.coerce.number().int().positive().max(2147483647);
const words = (max) => z.string().trim().max(max).default("");
const named = (max) => z.string().trim().min(1, "needs a name").max(max);
const orNull = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
const reading = (min, max) =>
  z.preprocess(
    (value) => (value === "" || value === undefined ? null : value),
    z.coerce.number().min(min).max(max).nullable(),
  );

export const pastedVisitReadSchema = z.object({
  text: z
    .string()
    .trim()
    .min(40, "is too short to be a prescription")
    .max(30000, "is too long. Paste one prescription at a time"),
});

export const pastedVisitContextSchema = z.object({
  patient_id: id,
  visit_date: isoDay,
  doctor_id: id.optional(),
});

export const pastedVisitSaveSchema = z.object({
  patient_id: id,
  doctor_id: id,
  update_visit: z
    .object({ appointment_id: id.nullable(), consultation_id: id.nullable() })
    .nullish(),
  visit_date: pastDay,
  time_slot: orNull(20),
  visit_type: z.enum(["New Patient", "Follow-Up"]),
  note: z.string().trim().min(1).max(30000),
  vitals: z.object({
    height: reading(30, 250),
    weight: reading(1, 400),
    bmi: reading(5, 100),
    bp_sys: reading(40, 300),
    bp_dia: reading(20, 200),
    pulse: reading(20, 250),
    waist: reading(20, 250),
    body_fat: reading(1, 80),
  }),
  diagnoses: z
    .array(
      z.object({ name: named(200), details: words(1000), status: z.enum(["Present", "Absent"]) }),
    )
    .max(60),
  labs: z
    .array(
      z.object({
        test: named(120),
        value: z.string().trim().min(1, "need a result").max(100),
        unit: words(40),
        date: pastDay,
      }),
    )
    .max(200),
  medications: z
    .array(
      z.object({
        name: named(200),
        form: words(40),
        dose: words(120),
        frequency: words(120),
        timing: words(200),
        when_to_take: z.array(z.string().max(40)).max(12).default([]),
        days_of_week: z.array(z.number().int().min(0).max(6)).max(7).default([]),
        route: words(40),
        instructions: words(1000),
      }),
    )
    .max(60),
  previous_medications: z
    .array(
      z.object({
        name: named(200),
        dose: words(120),
        frequency: words(120),
        status: words(40),
        reason: words(500),
      }),
    )
    .max(100),
  tests: z.array(named(120)).max(80),
  follow_up_date: isoDay.nullish().transform((value) => value || null),
  follow_up_with: orNull(2000),
  advice: orNull(5000),
});

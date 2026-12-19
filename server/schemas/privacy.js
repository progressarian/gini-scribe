import { z } from "zod";
import {
  CONSENT_GIVERS,
  CONSENT_PURPOSES,
  GUARDIAN_RELATIONS,
} from "../../shared/privacyConsent.js";
import { ACCESS_SECTIONS } from "../../shared/patientAccess.js";
import { REQUEST_KINDS, REQUEST_STATUSES } from "../../shared/privacyRequests.js";

const answers = (values) =>
  z.object({
    ...Object.fromEntries(CONSENT_PURPOSES.map((p) => [p.value, z.enum(values).optional()])),
    given_by: z.enum(CONSENT_GIVERS.map((g) => g.value)).optional(),
    guardian_name: z.string().trim().max(120).optional(),
    guardian_relation: z.enum(["", ...GUARDIAN_RELATIONS]).optional(),
  });

export const registrationConsentsSchema = answers(["granted", "declined"]);

export const consentAnswersSchema = answers(["granted", "declined", "withdrawn"])
  .strict()
  .refine((v) => CONSENT_PURPOSES.some((p) => v[p.value]), {
    message: "Choose at least one answer",
  });

const valuesOf = (list) => list.map((o) => o.value);
const emptyToUndefined = (schema) => z.preprocess((v) => (v === "" ? undefined : v), schema);
const paging = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};
const searchText = emptyToUndefined(z.string().trim().max(100).optional());
const day = emptyToUndefined(
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date")
    .optional(),
);

export const privacyRequestCreateSchema = z
  .object({
    patient_id: z.number().int().positive(),
    kind: z.enum(valuesOf(REQUEST_KINDS)),
    details: z.string().trim().min(5, "needs at least 5 characters").max(2000),
  })
  .strict();

export const privacyRequestUpdateSchema = z
  .object({
    status: z.enum(valuesOf(REQUEST_STATUSES)),
    note: z.string().trim().min(5, "needs at least 5 characters").max(2000),
  })
  .strict();

export const privacyRequestListSchema = z.object({
  ...paging,
  q: searchText,
  status: emptyToUndefined(z.enum(["pending", ...valuesOf(REQUEST_STATUSES)]).optional()),
});

export const accessLogListSchema = z.object({
  ...paging,
  patient: searchText,
  staff: searchText,
  section: emptyToUndefined(z.enum(valuesOf(ACCESS_SECTIONS)).optional()),
  from: day,
  to: day,
});

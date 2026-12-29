import { z } from "zod";
import { billingPatientSearchQuerySchema } from "./billing.js";

const PAGE_SIZE = 100;

export const patientHistoryPageSchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(PAGE_SIZE),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});

export const patientHistorySearchSchema = billingPatientSearchQuerySchema.extend({
  offset: patientHistoryPageSchema.shape.offset,
});

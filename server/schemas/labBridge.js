import { z } from "zod";
import { HOST_CODE_PATTERN, IDEMPOTENCY_KEY_PATTERN, LINK_STATES } from "../../shared/labBridge.js";

const astmTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/, "Use YYYY-MM-DDTHH:MM:SS")
  .nullable()
  .optional();

const bridgeResultSchema = z.object({
  code: z.string().regex(HOST_CODE_PATTERN, "Host code is 1–20 letters, digits, . _ or -"),
  value: z.string().max(40).nullable(),
  numeric: z.number().finite().nullable(),
  comparator: z.enum(["<", ">"]).nullable().optional(),
  qualitative: z.number().int().min(-2).max(3).nullable().optional(),
  unit: z.string().max(20).nullable().optional(),
  flag: z.string().max(4).nullable().optional(),
  rerun: z.boolean().default(false),
  alarms: z.array(z.string().max(10)).max(20).default([]),
  startedAt: astmTime,
  completedAt: astmTime,
});

export const labBridgeResultsSchema = z.object({
  idempotencyKey: z
    .string()
    .regex(IDEMPOTENCY_KEY_PATTERN, "Idempotency key is 8–128 safe characters"),
  analyzerId: z.number().int().positive(),
  sample: z.object({
    sampleId: z.string().trim().min(1).max(40),
    qc: z.boolean(),
    reportedAt: astmTime,
    results: z.array(bridgeResultSchema).min(1).max(200),
  }),
});

export const labBridgeHeartbeatSchema = z.object({
  version: z.string().max(40),
  drivers: z.array(z.string().max(30)).max(20),
  configVersion: z.number().int().min(0),
  outbox: z.object({ pending: z.number().int().min(0), dead: z.number().int().min(0) }).optional(),
  analyzers: z
    .array(
      z.object({
        id: z.number().int().positive(),
        linkState: z.enum(LINK_STATES),
        lastMessageAt: z.string().datetime({ offset: true }).nullable().optional(),
      }),
    )
    .max(50),
});

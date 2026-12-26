import { z } from "zod";
import {
  ANALYZER_MODE,
  BAUD_RATES,
  HOST_CODE_HINT,
  HOST_CODE_PATTERN,
  IDEMPOTENCY_KEY_PATTERN,
  NO_ORDER_REPLIES,
  LINK_STATES,
  MACHINE_CONTACT,
  ORDER_SEND_PROBLEM,
  OVERRIDE_REASON_MAX,
  PARITIES,
  TRANSPORT,
  TYPED_VALUE_MAX,
} from "../../shared/labBridge.js";

const astmTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/, "Use YYYY-MM-DDTHH:MM:SS")
  .nullable()
  .optional();

const bridgeResultSchema = z.object({
  code: z.string().trim().regex(HOST_CODE_PATTERN, HOST_CODE_HINT),
  value: z.string().max(40).nullable(),
  numeric: z.number().finite().nullable(),
  comparator: z.enum(["<", ">"]).nullable().optional(),
  qualitative: z.number().int().min(-2).max(3).nullable().optional(),
  unit: z.string().max(20).nullable().optional(),
  flag: z.string().max(4).nullable().optional(),
  rerun: z.boolean().default(false),
  alarms: z.array(z.string().max(40)).max(20).default([]),
  startedAt: astmTime,
  completedAt: astmTime,
});

const bridgeSampleSchema = z.object({
  sampleId: z.string().trim().min(1).max(40),
  qc: z.boolean(),
  reportedAt: astmTime,
  barcodeError: z.boolean().default(false),
  warnings: z.array(z.string().trim().min(1).max(80)).max(40).default([]),
  results: z.array(bridgeResultSchema).min(1).max(200),
});

const bridgeUnreadableSchema = z.object({
  reason: z.string().trim().min(1).max(200),
  lines: z.array(z.string().max(500)).min(1).max(400),
  receivedAt: z.string().datetime({ offset: true }).optional(),
});

export const labBridgeResultsSchema = z
  .object({
    idempotencyKey: z
      .string()
      .regex(IDEMPOTENCY_KEY_PATTERN, "Idempotency key is 8–128 safe characters"),
    analyzerId: z.number().int().positive(),
    listenOnly: z.boolean().default(false),
    sample: bridgeSampleSchema.optional(),
    unreadable: bridgeUnreadableSchema.optional(),
  })
  .refine((body) => Boolean(body.sample) !== Boolean(body.unreadable), {
    message: "Send either a sample or an unreadable message",
  });

export const labBridgeHeartbeatSchema = z.object({
  version: z.string().max(40),
  drivers: z.array(z.string().max(30)).max(20),
  configVersion: z.number().int().min(0),
  outbox: z.object({ pending: z.number().int().min(0), dead: z.number().int().min(0) }).optional(),
  takesOrders: z.array(z.number().int().positive()).max(50).default([]),
  analyzers: z
    .array(
      z.object({
        id: z.number().int().positive(),
        linkState: z.enum(LINK_STATES),
        lastMessageAt: z.string().datetime({ offset: true }).nullable().optional(),
        contact: z.enum(Object.values(MACHINE_CONTACT)).nullable().default(null),
        heardAt: z.string().datetime({ offset: true }).nullable().default(null),
        discarded: z.number().int().min(0).default(0),
      }),
    )
    .max(50),
});

export const labBridgeOrderSentSchema = z
  .object({
    sent: z.boolean(),
    codes: z.array(z.string().trim().regex(HOST_CODE_PATTERN, HOST_CODE_HINT)).min(1).max(100),
    problem: z.enum(Object.values(ORDER_SEND_PROBLEM)).nullable().default(null),
  })
  .refine((body) => body.sent || body.problem, { message: "Say why the order was not sent" });

const text = (max) => z.string().trim().min(1).max(max);
const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
const stamp = z.string().min(1, "Reload the page and try again");

export const labBridgeSaveSchema = z.object({
  name: text(80),
  location: optionalText(120),
  expectedUpdatedAt: stamp.optional(),
});

export const labActiveSchema = z.object({ isActive: z.boolean(), expectedUpdatedAt: stamp });

export const labAnalyzerSaveSchema = z
  .object({
    bridgeId: z.number().int().positive(),
    modelId: z.number().int().positive(),
    name: text(80),
    serialNo: optionalText(60),
    section: optionalText(60),
    transport: z.enum(Object.values(TRANSPORT)),
    port: text(60),
    host: optionalText(120),
    baud: z
      .number()
      .int()
      .refine((n) => BAUD_RATES.includes(n), "Pick a listed baud rate")
      .nullish(),
    dataBits: z.union([z.literal(7), z.literal(8)]).nullish(),
    parity: z.enum(PARITIES).nullish(),
    stopBits: z.union([z.literal(1), z.literal(2)]).nullish(),
    mode: z.enum(Object.values(ANALYZER_MODE)),
    expectedUpdatedAt: stamp.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.mode === ANALYZER_MODE.LISTEN && value.transport !== TRANSPORT.SERIAL) {
      ctx.addIssue({
        code: "custom",
        path: ["mode"],
        message: "Listen only needs a serial tap cable",
      });
    }
    if (value.transport === TRANSPORT.SERIAL) {
      for (const key of ["baud", "dataBits", "parity", "stopBits"]) {
        if (value[key] === null || value[key] === undefined) {
          ctx.addIssue({ code: "custom", path: [key], message: "Needed for a serial line" });
        }
      }
    }
    if (value.transport !== TRANSPORT.SERIAL && !/^\d{1,5}$/.test(value.port)) {
      ctx.addIssue({ code: "custom", path: ["port"], message: "Enter the network port number" });
    }
    if (value.transport === TRANSPORT.TCP_CLIENT && !value.host) {
      ctx.addIssue({ code: "custom", path: ["host"], message: "Enter the analyzer's IP address" });
    }
  });

export const labAnalyzerModelSaveSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{1,39}$/, "Use lower-case letters, digits and dashes")
    .optional(),
  vendor: text(60),
  name: text(80),
  driver: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{2,30}$/, "Pick a driver"),
  supportsHostQuery: z.boolean(),
  maxBarcodeLength: z.number().int().min(4).max(40),
  queryTimeoutS: z.number().int().min(2).max(120),
  noOrderReply: z.enum(NO_ORDER_REPLIES).default("no_order"),
  expectedUpdatedAt: stamp.optional(),
});

export const labAnalyzerCodeSaveSchema = z.object({
  hostCode: z.string().trim().regex(HOST_CODE_PATTERN, HOST_CODE_HINT),
  machineCode: optionalText(20),
  testId: z.union([z.string().regex(/^\d+$/), z.number().int().positive()]).transform(String),
  unit: optionalText(20),
  valueFactor: z.number().positive().default(1),
  qualitative: z.boolean().default(false),
  loinc: optionalText(20),
  notes: optionalText(300),
});

export const labAnalyzerCodeImportSchema = z.object({
  csv: z
    .string()
    .min(1, "Choose a CSV file")
    .max(1024 * 1024, "The file is larger than 1 MB"),
  dryRun: z.boolean(),
});

const resultIds = z
  .array(z.number().int().positive())
  .min(1, "Pick at least one result")
  .max(200, "Verify at most 200 results at a time");

export const labReviewVerifySchema = z.object({
  ids: resultIds,
  overrideReason: z
    .string()
    .trim()
    .min(3, "Say why these alarmed results are safe to verify")
    .max(OVERRIDE_REASON_MAX)
    .optional(),
});

export const labReviewValueSchema = z.object({
  value: z.string().trim().min(1, "Enter the value").max(TYPED_VALUE_MAX),
  was: z.string().max(80),
  reason: z.string().trim().min(3, "Say why the value is changed").max(200),
});

export const labReviewRejectSchema = z.object({
  ids: resultIds,
  reason: z.string().trim().min(3, "Say why these results are rejected").max(300),
});

export const labReviewMessageSchema = z.object({
  note: z
    .string()
    .trim()
    .min(3, "Say what was done, e.g. values entered by hand from the analyzer printout")
    .max(300),
});

export const labReviewFixSchema = z.object({
  barcode: z.string().trim().min(1, "Enter the tube number").max(40),
  results: z
    .array(
      z.object({
        index: z.number().int().min(0).nullable(),
        code: z.string().trim().regex(HOST_CODE_PATTERN, HOST_CODE_HINT),
        value: z.string().trim().max(TYPED_VALUE_MAX),
      }),
    )
    .min(1, "Keep at least one value")
    .max(200),
});

export const labAnalyzerIgnoreSchema = z.object({
  hostCodes: z
    .array(z.string().trim().regex(HOST_CODE_PATTERN, HOST_CODE_HINT))
    .min(1, "Enter at least one code")
    .max(100, "Ignore at most 100 codes at a time"),
  reason: optionalText(200),
});

export const labReviewLinkSchema = z
  .object({
    barcode: z.string().trim().min(1, "Barcode is missing").max(40),
    orderId: z.string().uuid().optional(),
    caseNo: z.string().trim().min(1).max(40).optional(),
    sampleId: z.string().uuid().optional(),
  })
  .refine((body) => Boolean(body.orderId) !== Boolean(body.caseNo), {
    message: "Pick one order to link the tube to",
  });

export const labMachineOrderSchema = z.strictObject({
  modelIds: z.array(z.number().int().positive()).min(1).max(50),
});

export const labTestMachinesSchema = z.strictObject({
  modelIds: z.array(z.number().int().positive()).max(10).nullable(),
});

import { z } from "zod";
import {
  LAB_PATIENT_FIELD_KEYS,
  LAB_QR_POSITIONS,
  LAB_REPORT_COLOR_PATTERN,
  LAB_REPORT_LIMITS as LIMITS,
  LAB_TEXT_HINT,
  SIGNATORY_COUNT,
  isPrintableLabText,
} from "../../shared/labReportLayout.js";

const text = (max) => z.string().trim().max(max).refine(isPrintableLabText, LAB_TEXT_HINT);

const textFields = (limits) =>
  Object.fromEntries(Object.entries(limits).map(([key, max]) => [key, text(max)]));

const color = z
  .string()
  .trim()
  .toUpperCase()
  .regex(LAB_REPORT_COLOR_PATTERN, "Use a colour code like #0E2240");

const inRange = ({ min, max }) => z.number().min(min).max(max);

export const labReportLayoutSchema = z.object({
  header: z.object({
    ...textFields(LIMITS.header),
    showLogo: z.boolean(),
    showName: z.boolean(),
    showAccreditation: z.boolean(),
    color,
  }),
  patientFields: z
    .array(z.object({ key: z.enum(LAB_PATIENT_FIELD_KEYS), show: z.boolean() }))
    .max(LAB_PATIENT_FIELD_KEYS.length),
  results: z.object({
    ...textFields(LIMITS.results),
    showUnit: z.boolean(),
    showRange: z.boolean(),
    highlightAbnormal: z.boolean(),
    newPagePerPanel: z.boolean(),
    fontSize: inRange(LIMITS.FONT_SIZE),
    accentColor: color,
  }),
  showSignatures: z.boolean(),
  signatories: z.array(z.object(textFields(LIMITS.signatory))).max(SIGNATORY_COUNT),
  qr: z.object({
    ...textFields(LIMITS.qr),
    show: z.boolean(),
    position: z.enum(LAB_QR_POSITIONS),
    sizeMm: inRange(LIMITS.QR_SIZE_MM),
  }),
  footer: z.object({ ...textFields(LIMITS.footer), showPageNumbers: z.boolean(), color }),
});

export const labReportIssueSchema = z.object({
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/, "Reload the results and try again"),
});

export const labReportQrStopSchema = z.object({
  reason: z.string().trim().min(3, "Say why the QR is being stopped").max(300),
  renew: z.boolean().default(false),
});

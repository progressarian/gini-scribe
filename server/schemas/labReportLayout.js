import { z } from "zod";
import {
  DEFAULT_LAB_REPORT_LAYOUT as DEFAULTS,
  LAB_PATIENT_FIELD_KEYS,
  LAB_REPORT_COLOR_PATTERN,
  LAB_REPORT_LIMITS as LIMITS,
  LAB_SIGNATURE_PLACEMENTS,
  LAB_TEXT_HINT,
  SIGNATORY_COUNT,
  isPrintableLabText,
} from "../../shared/labReportLayout.js";

const text = (max) => z.string().trim().max(max).refine(isPrintableLabText, LAB_TEXT_HINT);

const color = z
  .string()
  .trim()
  .toUpperCase()
  .regex(LAB_REPORT_COLOR_PATTERN, "Use a colour code like #0E2240");

const inRange = ({ min, max }) => z.number().min(min).max(max);

const fieldFor = (key, sample, limit) => {
  if (typeof sample === "boolean") return z.boolean();
  if (/color$/i.test(key)) return color;
  if (typeof sample === "number") return inRange(limit);
  return Array.isArray(limit) ? z.enum(limit) : text(limit);
};

const partSchema = (sample, limits = {}) =>
  z.object(
    Object.fromEntries(
      Object.entries(sample).map(([key, value]) => [key, fieldFor(key, value, limits[key])]),
    ),
  );

const margins = partSchema(DEFAULTS.margins.withLetterhead, LIMITS.margins);

export const labReportLayoutSchema = z.object({
  margins: z.object({
    withLetterhead: margins,
    withoutLetterhead: margins,
    keepHeaderSpace: z.boolean(),
  }),
  header: partSchema(DEFAULTS.header, LIMITS.header),
  patientBlock: partSchema(DEFAULTS.patientBlock, LIMITS.patientBlock),
  patientFields: z
    .array(z.object({ key: z.enum(LAB_PATIENT_FIELD_KEYS), show: z.boolean() }))
    .max(LAB_PATIENT_FIELD_KEYS.length),
  results: partSchema(DEFAULTS.results, LIMITS.results),
  showSignatures: z.boolean(),
  signaturePlacement: z.enum(LAB_SIGNATURE_PLACEMENTS),
  signatories: z.array(partSchema(DEFAULTS.signatories[0], LIMITS.signatory)).max(SIGNATORY_COUNT),
  qr: partSchema(DEFAULTS.qr, LIMITS.qr),
  footer: partSchema(DEFAULTS.footer, LIMITS.footer),
});

export const labReportIssueSchema = z.object({
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/, "Reload the results and try again"),
  saveFile: z.boolean().default(true),
});

export const labReportPdfRemoveSchema = z.object({
  docIds: z.array(z.number().int().positive()).min(1, "Pick at least one PDF").max(50),
  reason: z.string().trim().min(3, "Say why the PDF is being removed").max(300),
});

export const labReportQrStopSchema = z.object({
  reason: z.string().trim().min(3, "Say why the QR is being stopped").max(300),
  renew: z.boolean().default(false),
});

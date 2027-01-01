import { LAB_PRINT_VALUES, LAB_REPORT_LIMITS } from "../../shared/labReportLayout.js";
import { RX_COLOR_PATTERN, RX_FOOTER_LIMITS, RX_HEADER_LIMITS } from "../../shared/rxLetterhead.js";
import { DEFAULT_RX_SECTION_ORDER } from "../../shared/rxSections.js";
import { isValidRefNo, normalizeRefNo, REF_NO_HINT } from "../../shared/patientRefNo.js";
import {
  BLOCKED_OPTIONS,
  DIAGNOSIS_MAX,
  MAX_FILTER_AGE,
  NOT_SEEN_OPTIONS,
  PATIENT_SORTS,
  SEX_OPTIONS,
  VISIT_COUNT_OPTIONS,
} from "../../shared/patientListFilters.js";
import { z } from "zod";
import { registrationConsentsSchema } from "./privacy.js";
import {
  FLOOR_CASE_PREFIX_PATTERN,
  HEALTHRAY_CASE_PREFIX,
  LABEL_FIELD_KEYS,
  LABEL_LIMITS,
  REPRINT_REASON_MAX,
  SAMPLE_SUFFIX_PATTERN,
  TUBE_HEX_PATTERN,
} from "../../shared/labLabels.js";
import { holidayTitleError } from "../../shared/clinicHolidays.js";
import { CATEGORIES, TRIAGE_FILTERS } from "../../shared/giniflowStatus.js";
import { MED_SLOT_KEYS } from "../../shared/giniflowMedTiming.js";
import { SPECIALTY_VALUES, URGENCY_VALUES } from "../../shared/giniflowReferrals.js";
import { CASE_ACTION_VERBS } from "../../shared/labStages.js";
import { LAB_SIDES } from "../../shared/labRoute.js";
import { CATEGORIES as TEST_CATEGORIES } from "../services/giniflow/testCatalog.js";
import { MACHINE_SAMPLE_FLOW } from "../../shared/machineStages.js";
import {
  ORDERING_CANCEL_REASON_VALUES,
  TEST_CANCEL_REASON_VALUES,
} from "../../shared/testCancelReasons.js";
import { TEAM_NOTE_MAX } from "../../shared/testOrderNote.js";
import { TEST_URGENCY_VALUES } from "../../shared/testUrgency.js";
import { HOME_NOTE_MAX } from "../../shared/homeCollectors.js";
import { TOKEN_MAX, TOKEN_MIN } from "../../shared/giniflowTokens.js";
import { QUEUE_STAGES } from "../../shared/chiefQueue.js";
import { UPI_APPS } from "../../shared/billingVocab.js";
import { RX_FOLLOWUP_ACTIONS, RX_FOLLOWUP_RESOLVES } from "../../shared/rxFollowups.js";
import { HOLD_DECISIONS, HOLD_NOTE_MAX, HOLD_NOTE_MIN } from "../../shared/coordinatorHold.js";
import { TESTS_DUE_KEYS } from "../../shared/testsDue.js";
import { CERTIFICATE_BODY_MAX } from "../../shared/medicalCertificate.js";
import { MO_HISTORY_MAX } from "../../shared/moHistory.js";
import { DIAGNOSIS_TEXT_MAX } from "../../shared/diagnosisText.js";
import {
  ACANTHOSIS_GRADES,
  EXAM_FINDING_STATES,
  EXAM_REGIONS,
  HISTORY_TEXT_FIELDS,
  HISTORY_YES_NO_FIELDS,
  JVP_VALUES,
  scaleStates,
  WORKUP_NOTE_MAX,
  WORKUP_TEXT_MAX,
  YES_NO,
} from "../../shared/newPatientWorkup.js";
import { ALLERGY_STATES } from "../../shared/giniflowAllergy.js";
import { DESK_CONSULT_CHOICES } from "../../shared/directConsult.js";
import {
  CALL_FILTER_VALUES,
  CLOSE_OUTCOMES,
  FOLLOWUP_KIND_GROUPS,
  FOLLOWUP_STATUSES,
  REASON_MAX,
  REASON_MIN,
} from "../../shared/careFollowups.js";
import {
  APP_PAGE_VALUES,
  CAMPAIGN_CATEGORIES,
  NOTIFICATION_CATEGORY_VALUES,
} from "../../shared/patientNotifications.js";

// Canonical patient-facing "when to take" vocabulary. Must stay in sync
// with src/config/medicationTimings.js and the Postgres when_to_take_pill
// ENUM. The Zod transform below accepts arrays, comma-separated strings
// (legacy AI output), or null and normalises everything to a string array
// of validated pill labels.
const WHEN_TO_TAKE_PILLS = [
  "Fasting",
  "Before breakfast",
  "After breakfast",
  "Before lunch",
  "After lunch",
  "Before dinner",
  "After dinner",
  "At bedtime",
  "SOS only",
  "Any time",
];
const PILL_BY_LOWER = new Map(WHEN_TO_TAKE_PILLS.map((p) => [p.toLowerCase(), p]));

// Normalise whatever an insert path receives (AI raw string, legacy
// comma-separated string, JS array, or null) into a deduped array of valid
// pill labels — or null when nothing recognisable is left. Returning null
// for empty input lets COALESCE in upserts keep any existing value.
export function normalizeWhenToTake(v) {
  if (v == null) return null;
  const tokens = Array.isArray(v) ? v : String(v).split(",");
  const out = [];
  const seen = new Set();
  for (const raw of tokens) {
    const canonical = PILL_BY_LOWER.get(
      String(raw || "")
        .trim()
        .toLowerCase(),
    );
    if (canonical && !seen.has(canonical)) {
      seen.add(canonical);
      out.push(canonical);
    }
  }
  return out.length ? out : null;
}

const whenToTakeArr = z
  .union([z.array(z.string()), z.string()])
  .optional()
  .nullable()
  .transform((v) => {
    if (v == null) return null;
    const tokens = Array.isArray(v) ? v : String(v).split(",");
    const out = [];
    const seen = new Set();
    for (const raw of tokens) {
      const canonical = PILL_BY_LOWER.get(
        String(raw || "")
          .trim()
          .toLowerCase(),
      );
      if (canonical && !seen.has(canonical)) {
        seen.add(canonical);
        out.push(canonical);
      }
    }
    return out.length ? out : null;
  });

// ---- Reusable primitives ----
const MAX_RECORD_ID = 2147483647;
const optStr = z.string().optional().nullable();
const optNum = z
  .union([z.number(), z.string().transform(Number)])
  .optional()
  .nullable();
const optInt = z
  .union([z.number().int(), z.string().transform((v) => parseInt(v))])
  .optional()
  .nullable();
const optDate = z.string().optional().nullable(); // ISO date strings
const optBool = z.boolean().optional().nullable();

// ---- Auth ----
export const loginSchema = z.object({
  doctor_id: z.number({ required_error: "doctor_id is required" }).int().max(MAX_RECORD_ID),
  pin: z.string({ required_error: "PIN is required" }).min(1, "PIN is required"),
});

export const doctorRemovalSchema = z.object({
  reason: z
    .string({ required_error: "Give a reason for deleting this doctor" })
    .trim()
    .min(1, "Give a reason for deleting this doctor")
    .max(500),
});

export const doctorPinResetSchema = z.object({
  pin: z
    .string({ required_error: "Enter the new 4-digit PIN" })
    .regex(/^\d{4}$/, "Enter a 4-digit PIN, numbers only"),
});

export const ownPinSchema = doctorPinResetSchema.extend({
  current_pin: z
    .string({ required_error: "Enter your current PIN" })
    .min(1, "Enter your current PIN")
    .max(72, "That current PIN is not right"),
});

export const refreshTokenSchema = z.object({
  refresh_token: z
    .string({ required_error: "refresh_token is required" })
    .min(1, "refresh_token is required"),
});

// ---- Patients ----
// A phone with letters in it is not a number anyone can ring — it is a typo or
// a paste of something else. Kept to that one rule rather than the strict
// 10-digit mobile the forms enforce, because the same schema guards edits to
// legacy records whose stored numbers are landlines or partial (26 today).
const phoneField = optStr.refine((v) => !v || !/[A-Za-z]/.test(v), {
  message: "Phone number cannot contain letters",
});

const refNoField = z
  .string()
  .transform(normalizeRefNo)
  .refine(isValidRefNo, { message: REF_NO_HINT })
  .optional()
  .nullable();

const filterAge = z.coerce.number().int().min(0).max(MAX_FILTER_AGE).optional();
const filterDate = z.iso.date("Enter a valid date").optional();
const filterChoice = (options) => z.enum(options.map((option) => option.value)).optional();

export const patientListQuerySchema = z.looseObject({
  sort: filterChoice(PATIENT_SORTS),
  sex: filterChoice(SEX_OPTIONS),
  age_min: filterAge,
  age_max: filterAge,
  scheme: z.string().trim().max(50).optional(),
  diagnosis: z.string().trim().max(DIAGNOSIS_MAX).optional(),
  visits: filterChoice(VISIT_COUNT_OPTIONS),
  not_seen: filterChoice(NOT_SEEN_OPTIONS),
  visited_from: filterDate,
  visited_to: filterDate,
  registered_from: filterDate,
  registered_to: filterDate,
  blocked: filterChoice(BLOCKED_OPTIONS),
});

export const patientCreateSchema = z
  .object({
    name: optStr,
    phone: phoneField,
    dob: optDate,
    age: optInt,
    sex: z.enum(["Male", "Female", "Other"]).optional().nullable(),
    file_no: optStr,
    ref_no: refNoField,
    abha_id: optStr,
    health_id: optStr,
    aadhaar: z.string().trim().max(20).optional().nullable(),
    govt_id: z.string().trim().max(40).optional().nullable(),
    govt_id_type: optStr,
    email: optStr,
    address: optStr,
    // The billing scheme the patient is entitled to, and their card number.
    // "" clears the tag — a lapsed CGHS card goes back to General — so an empty
    // string is meaningful here and must not be coerced to null.
    scheme_code: z.string().trim().max(32).optional().nullable(),
    scheme_ref: z.string().trim().max(64).optional().nullable(),
    // "Who referred you?" — written to crm.patient_referral_sources, never to
    // a column on patients. `none_self` is a real answer; an absent object
    // means nobody was asked, which is a different thing and lands the patient
    // in crm.v_attribution_unknown.
    referral_source: z
      .object({
        answer_type: z.enum(["doctor", "free_text", "none_self"]),
        doctor_id: z.string().uuid().optional().nullable(),
        free_text: z.string().trim().max(200).optional().nullable(),
      })
      .optional()
      .nullable(),
    // The one sanctioned way to create a patient without asking. Flow check-in
    // resolves-or-creates mid-queue and must not stop to run a doctor picker.
    allow_unattributed: z.boolean().optional(),
    registration: z.enum(["desk"]).optional(),
    consents: registrationConsentsSchema.optional(),
    consent_in_app: z.boolean().optional(),
  })
  .passthrough();

// ---- Labs ----
export const labCreateSchema = z.object({
  test_name: z.string({ required_error: "test_name is required" }).min(1),
  result: z.union([z.string(), z.number()]),
  unit: optStr,
  flag: optStr,
  ref_range: optStr,
  test_date: optDate,
  consultation_id: optInt,
});

// ---- Consultations ----
const patientField = z
  .object({
    name: optStr,
    phone: optStr,
    fileNo: optStr,
    age: z.union([z.number(), z.string(), z.null()]).optional(),
    sex: optStr,
    abhaId: optStr,
    healthId: optStr,
    aadhaar: optStr,
    govtId: optStr,
    govtIdType: optStr,
    dob: optDate,
    address: optStr,
  })
  .passthrough();

const vitalsField = z
  .object({
    bp_sys: optNum,
    bp_dia: optNum,
    pulse: optNum,
    temp: optNum,
    spo2: optNum,
    weight: optNum,
    height: optNum,
    bmi: optNum,
    waist: optNum,
    body_fat: optNum,
    muscle_mass: optNum,
  })
  .passthrough()
  .optional()
  .nullable();

export const consultationCreateSchema = z
  .object({
    patient: patientField,
    vitals: vitalsField,
    moData: z.any().optional().nullable(),
    conData: z.any().optional().nullable(),
    moTranscript: optStr,
    conTranscript: optStr,
    quickTranscript: optStr,
    moName: optStr,
    conName: optStr,
    planEdits: z.any().optional().nullable(),
    moDoctorId: optInt,
    conDoctorId: optInt,
    visitDate: optDate,
  })
  .passthrough();

// ---- History import ----
export const historyCreateSchema = z
  .object({
    visit_date: z.string({ required_error: "visit_date is required" }),
    visit_type: optStr,
    doctor_name: optStr,
    specialty: optStr,
    vitals: vitalsField,
    diagnoses: z
      .array(
        z
          .object({
            id: optStr,
            label: optStr,
            status: optStr,
          })
          .passthrough(),
      )
      .optional()
      .nullable(),
    medications: z
      .array(
        z
          .object({
            name: z.string(),
            composition: optStr,
            dose: optStr,
            frequency: optStr,
            timing: optStr,
            when_to_take: whenToTakeArr,
            is_active: optBool,
            started_date: optDate,
          })
          .passthrough(),
      )
      .optional()
      .nullable(),
    labs: z
      .array(
        z
          .object({
            test_name: z.string(),
            result: z.union([z.string(), z.number()]).optional().nullable(),
            unit: optStr,
            flag: optStr,
            ref_range: optStr,
          })
          .passthrough(),
      )
      .optional()
      .nullable(),
  })
  .passthrough();

// ---- Documents ----
export const documentCreateSchema = z.object({
  doc_type: optStr,
  title: optStr,
  file_name: optStr,
  file_url: optStr,
  extracted_text: optStr,
  extracted_data: z.any().optional().nullable(),
  doc_date: optDate,
  source: optStr,
  uploaded_by_patient: z.boolean().optional(),
  notes: optStr,
  consultation_id: optInt,
});

export const fileUploadSchema = z.object({
  base64: z.string({ required_error: "base64 data is required" }).min(1),
  mediaType: z.string().optional(),
  fileName: z.string({ required_error: "fileName is required" }).min(1),
  clientExtracts: z.boolean().optional(),
});

// ---- Appointments ----
export const appointmentCreateSchema = z.object({
  patient_id: optInt,
  patient_name: z.string({ required_error: "patient_name is required" }).min(1),
  file_no: optStr,
  phone: optStr,
  doctor_name: optStr,
  appointment_date: z
    .string({ required_error: "appointment_date is required" })
    .min(1, "Date is required"),
  time_slot: optStr,
  visit_type: z.enum(["OPD", "IPD", "Telehealth", "Follow-up", "Lab"]).optional().default("OPD"),
  notes: optStr,
  category: optStr,
  is_walkin: optBool,
  // Admin override for availability enforcement (else validate() strips it).
  force: optBool,
});

export const appointmentUpdateSchema = z.object({
  doctor_name: optStr,
  appointment_date: optDate,
  time_slot: optStr,
  visit_type: optStr,
  status: z
    .enum(["scheduled", "in-progress", "completed", "cancelled", "no_show"])
    .optional()
    .nullable(),
  notes: optStr,
  // Admin override for availability enforcement (else validate() strips it).
  force: optBool,
});

// ---- Messages ----
export const messageCreateSchema = z.object({
  message: z.string({ required_error: "message is required" }).min(1),
  sender_name: optStr,
  sender_role: optStr,
});

// Conversation-centric (2026-04-23)
// As of 2026-04-25, lab/reception messages may carry an attachment in place
// of (or alongside) text. message and attachment_path are individually
// optional, but at least one must be present.
export const CHAT_ATTACHMENT_MIMES = [
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/heic",
  "image/heif",
  "image/webp",
  "application/pdf",
];

export const conversationMessageSchema = z
  .object({
    message: z.string().max(4000).optional().nullable(),
    attachment_path: optStr,
    attachment_mime: z.enum(CHAT_ATTACHMENT_MIMES).optional().nullable(),
    attachment_name: optStr,
  })
  .refine(
    (v) =>
      (typeof v.message === "string" && v.message.trim().length > 0) ||
      (typeof v.attachment_path === "string" && v.attachment_path.length > 0),
    { message: "message or attachment_path is required" },
  )
  .refine(
    (v) =>
      !v.attachment_path || (typeof v.attachment_mime === "string" && v.attachment_mime.length > 0),
    { message: "attachment_mime is required when attachment_path is set" },
  );

export const conversationAttachmentSchema = z.object({
  base64: z.string({ required_error: "base64 data is required" }).min(1),
  mediaType: z.enum(CHAT_ATTACHMENT_MIMES, {
    required_error: "mediaType is required",
  }),
  fileName: z.string({ required_error: "fileName is required" }).min(1),
});

export const ensureConversationSchema = z.object({
  kind: z.enum(["doctor", "lab", "reception"]),
  doctor_id: optStr,
  doctor_name: optStr,
});

// ---- Clinical Reasoning ----
export const reasoningCreateSchema = z.object({
  patient_id: optInt,
  doctor_id: optInt,
  doctor_name: z.string({ required_error: "doctor_name is required" }).min(1),
  reasoning_text: z.string({ required_error: "reasoning_text is required" }).min(1),
  primary_condition: optStr,
  secondary_conditions: z.array(z.string()).optional().nullable(),
  reasoning_tags: z.array(z.string()).optional().nullable(),
  capture_method: z.enum(["text", "audio", "both"]).optional().default("text"),
  patient_context: optStr,
});

export const reasoningUpdateSchema = z.object({
  reasoning_text: optStr,
  primary_condition: optStr,
  secondary_conditions: z.array(z.string()).optional().nullable(),
  reasoning_tags: z.array(z.string()).optional().nullable(),
  capture_method: z.enum(["text", "audio", "both"]).optional().nullable(),
  audio_transcript: optStr,
  transcription_status: optStr,
});

export const audioUploadSchema = z.object({
  base64: z.string({ required_error: "base64 data is required" }).min(1),
  duration: optNum,
});

// ---- Rx Review Feedback ----
export const rxFeedbackCreateSchema = z.object({
  patient_id: z.number({ required_error: "patient_id is required" }).int().max(MAX_RECORD_ID),
  doctor_id: optInt,
  doctor_name: z.string({ required_error: "doctor_name is required" }).min(1),
  ai_rx_analysis: optStr,
  ai_model: optStr,
  agreement_level: z.string({ required_error: "agreement_level is required" }),
  feedback_text: optStr,
  correct_approach: optStr,
  reason_for_difference: optStr,
  disagreement_tags: z.array(z.string()).optional().nullable(),
  primary_condition: optStr,
  medications_involved: z.array(z.string()).optional().nullable(),
  severity: optStr,
});

export const rxAudioUploadSchema = z.object({
  base64: z.string({ required_error: "base64 data is required" }).min(1),
});

// ---- Medicine collection (pharmacy fulfillment) ----
const COLLECTION_STATUS = ["given", "not_given", "partial"];
const reasonRequired = (status, reason) =>
  status === "given" || !!(reason && String(reason).trim());

export const collectionMarkSchema = z
  .object({
    status: z.enum(COLLECTION_STATUS),
    reason: optStr, // out_of_stock | patient_declined | buying_outside | not_available | other
    qty_note: optStr,
    date: optDate,
    appointment_id: optInt,
  })
  .refine((v) => reasonRequired(v.status, v.reason), {
    message: "reason is required when not given / partial",
    path: ["reason"],
  });

export const collectionBulkSchema = z.object({
  date: optDate,
  items: z
    .array(
      z
        .object({
          medication_id: z
            .number({ required_error: "medication_id is required" })
            .int()
            .max(MAX_RECORD_ID),
          status: z.enum(COLLECTION_STATUS),
          reason: optStr,
          qty_note: optStr,
        })
        .refine((i) => reasonRequired(i.status, i.reason), {
          message: "reason is required for not-given / partial items",
          path: ["reason"],
        }),
    )
    .min(1, "at least one item is required"),
});

// ---- Doctor Management & Availability ----
// See docs/doctor-management/03-api-endpoints.md §9.

// Reject windows that start before today (no leave/emergency in the past).
const notPastStart = (v) => v.start_date >= new Date().toISOString().slice(0, 10);
const notPastStartOpts = { message: "Cannot select a past date", path: ["start_date"] };

export const unavailabilityCreateSchema = z
  .object({
    type: z.enum(["leave", "holiday"]).optional().default("leave"),
    start_date: z.string({ required_error: "start_date is required" }).min(1),
    end_date: z.string({ required_error: "end_date is required" }).min(1),
    slot_labels: z.array(z.string()).optional().nullable(),
    reason: optStr,
  })
  .refine((v) => v.end_date >= v.start_date, {
    message: "end_date must be >= start_date",
    path: ["end_date"],
  })
  .refine(notPastStart, notPastStartOpts);

export const clinicHolidayCreateSchema = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date"),
    to: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date")
      .optional(),
    title: z
      .string()
      .trim()
      .refine((v) => !holidayTitleError(v), { error: (issue) => holidayTitleError(issue.input) }),
  })
  .strict();

const hhmmTime = z.string().regex(/^\d{2}:\d{2}$/, "time must be HH:MM");
export const slotTemplateClearSchema = z.object({
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "pick the date to clear from"),
});

const capField = z.number().int().min(0).max(99).nullable().optional();
const slotCapFields = {
  capNew: capField,
  capFollowup: capField,
  capWalkin: capField,
  capWithin3: capField,
  capApp: capField,
};

export const openSundaySchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "pick a Sunday"),
    note: z.string().trim().max(300, "keep the note under 300 characters").optional(),
  })
  .strict();

export const closeSundaySchema = z.object({ confirm: z.boolean().optional() }).strict();

export const slotDateCapsSchema = z.object({
  reason: z.string().trim().min(1, "say why this date is different").max(300),
  slots: z
    .array(z.object({ start: hhmmTime, ...slotCapFields }))
    .min(1, "pick at least one slot")
    .max(96),
});

export const slotTemplateSchema = z.object({
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "pick the date this schedule starts"),
  note: z.string().max(200).optional().nullable(),
  template: z.object({
    partialLast: z.enum(["drop", "short"]).optional().default("drop"),
    hours: z
      .array(
        z.object({
          weekday: z.number().int().min(0).max(6),
          start: hhmmTime,
          end: hhmmTime,
          slotMinutes: z.number().int(),
          capNew: z.number().int().min(0).max(99).nullable().optional(),
          capFollowup: z.number().int().min(0).max(99).nullable().optional(),
          capWalkin: z.number().int().min(0).max(99).nullable().optional(),
          capWithin3: z.number().int().min(0).max(99).nullable().optional(),
          capApp: capField,
        }),
      )
      .max(28),
    slotCaps: z
      .array(
        z.object({
          weekday: z.number().int().min(0).max(6),
          start: hhmmTime,
          ...slotCapFields,
        }),
      )
      .max(672)
      .optional()
      .default([]),
    breaks: z
      .array(
        z.object({
          weekday: z.number().int().min(0).max(6).nullable(),
          name: z.string(),
          start: hhmmTime,
          end: hhmmTime,
        }),
      )
      .max(70)
      .optional()
      .default([]),
  }),
});

export const slotTemplateApplySchema = slotTemplateSchema.extend({
  effective_until: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "pick the last day of this schedule")
    .optional()
    .nullable(),
  doctor_ids: z.array(z.number().int().max(MAX_RECORD_ID)).min(1).max(500).optional(),
  all: z.boolean().optional(),
  dry_run: z.boolean().optional().default(true),
});

// A break is a slot-scoped unavailability — slots are required.
export const breakCreateSchema = z
  .object({
    start_date: z.string({ required_error: "start_date is required" }).min(1),
    end_date: z.string({ required_error: "end_date is required" }).min(1),
    slot_labels: z.array(z.string().min(1)).min(1, "pick at least one slot"),
    reason: optStr,
  })
  .refine((v) => v.end_date >= v.start_date, {
    message: "end_date must be >= start_date",
    path: ["end_date"],
  })
  .refine(notPastStart, notPastStartOpts);

export const unavailabilityUpdateSchema = z.object({
  start_date: optDate,
  end_date: optDate,
  slot_labels: z.array(z.string()).optional().nullable(),
  reason: optStr,
  status: z.enum(["active", "cancelled"]).optional(),
});

export const emergencyLeaveSchema = z
  .object({
    start_date: z.string({ required_error: "start_date is required" }).min(1),
    end_date: z.string({ required_error: "end_date is required" }).min(1),
    slot_labels: z.array(z.string()).optional().nullable(),
    from_now: optBool,
    reason: optStr,
  })
  .refine((v) => v.end_date >= v.start_date, {
    message: "end_date must be >= start_date",
    path: ["end_date"],
  })
  .refine(notPastStart, notPastStartOpts);

export const reassignBulkSchema = z.object({
  trigger: optStr,
  unavailability_id: optInt,
  reason: optStr,
  moves: z
    .array(
      z.object({
        appointment_id: z
          .number({ required_error: "appointment_id is required" })
          .int()
          .max(MAX_RECORD_ID),
        to_doctor_id: z
          .number({ required_error: "to_doctor_id is required" })
          .int()
          .max(MAX_RECORD_ID),
        to_doctor_name: z.string({ required_error: "to_doctor_name is required" }).min(1),
      }),
    )
    .min(1, "at least one move is required"),
});

export const reassignSingleSchema = z.object({
  to_doctor_id: z.number({ required_error: "to_doctor_id is required" }).int().max(MAX_RECORD_ID),
  to_doctor_name: z.string({ required_error: "to_doctor_name is required" }).min(1),
  reason: optStr,
  trigger: optStr,
  plan: z.enum(["booking", "preferred"]).optional(),
});

// ── Gini Flow (docs/gini-flow/) ─────────────────────────────────────────────
// The board's date is optional and defaults to the IST today. It is validated
// rather than pattern-matched in the route so a malformed value returns 400
// instead of silently showing today's board under yesterday's heading.
const reportDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "dates must be YYYY-MM-DD")
  .refine((d) => !Number.isNaN(Date.parse(d)), "that is not a real date");

const reportRange = (schema) =>
  schema
    .refine((q) => q.start <= q.end, {
      message: "The start date must be on or before the end date",
    })
    .refine((q) => (Date.parse(q.end) - Date.parse(q.start)) / 86400000 < 92, {
      message: "Choose a range of 92 days or fewer",
    });

export const giniflowReportQuerySchema = reportRange(
  z.object({ start: reportDay, end: reportDay }),
);

export const giniflowReportPatientsQuerySchema = reportRange(
  z.object({
    start: reportDay,
    end: reportDay,
    hour: z.coerce.number().int().min(0).max(23).optional(),
  }),
);

export const giniflowDateQuerySchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .refine((d) => !Number.isNaN(Date.parse(d)), "date is not a real date")
    .optional(),
});

export const giniflowStationGroupQuerySchema = giniflowDateQuerySchema.extend({
  group: z.string().trim().max(20).optional(),
});

export const giniflowStationSearchGroupQuerySchema = giniflowStationGroupQuerySchema.extend({
  q: z.string().trim().max(60).optional(),
});

// The station queue endpoints return one group's rows instead of the whole day
// when `group` is given. Kept as a plain trimmed string rather than an enum:
// each station has its own group names, and the service is what knows them —
// an unknown value falls back to the full day rather than 400ing a screen.
const stationGroup = z.string().trim().max(20).optional();

// The machine room's queue. Both filters are named here so an unknown value is
// a 400 rather than something the service has to guess at.
export const giniflowMachineQuerySchema = z.object({
  machine: z.string().trim().max(20).optional(),
  group: z.string().trim().max(20).optional(),
  q: z.string().trim().max(60).optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .optional(),
});

// Raising a machine test at the machine. The machine is named rather than the
// test, because the technician is standing at one.
export const giniflowMachineAddSchema = z.object({
  visitId: z.string().uuid(),
  machine: z.string().trim().min(2).max(20),
});

export const giniflowMachineAdvanceSchema = z.object({
  to: z.enum(MACHINE_SAMPLE_FLOW),
  reportUrl: z.string().url().max(2000).nullish(),
});

const cancelRefundAmount = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z.coerce.number().min(0).max(1000000).optional(),
);

export const giniflowTestCancelSchema = z.object({
  reason: z.enum(TEST_CANCEL_REASON_VALUES),
  note: z.string().trim().max(160).optional(),
  refundAmount: cancelRefundAmount,
  testId: z.string().uuid().optional(),
  caseNos: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
});

export const giniflowCaseCancelSchema = giniflowTestCancelSchema.extend({
  caseNos: z.array(z.string().trim().min(1).max(40)).min(1).max(20),
  patientId: z.coerce.number().int().positive().max(MAX_RECORD_ID),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD"),
  testName: z.string().trim().min(1).max(200).optional(),
});

const labCancelRoom = z.enum(["collection", "processing"]).nullish();

export const giniflowLabTestCancelSchema = giniflowTestCancelSchema.extend({
  room: labCancelRoom,
});

export const giniflowLabCaseCancelSchema = giniflowCaseCancelSchema.extend({
  room: labCancelRoom,
});

export const giniflowTestRestoreSchema = z.strictObject({});

export const giniflowStartCancelSchema = z.object({
  reason: z.string().trim().max(160).nullish(),
  room: z.enum(["collection", "processing"]).nullish(),
});

export const giniflowStationReleaseSchema = z.object({
  reason: z.string().trim().min(3, "Say why the patient is being released").max(160),
});

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD");

export const giniflowOutsidePendingQuerySchema = z.object({
  q: z.string().trim().max(60).optional(),
  from: isoDay.optional(),
  to: isoDay.optional(),
  status: z.enum(["all", "collected", "sent", "uploaded"]).optional(),
  page: z
    .string()
    .regex(/^\d{1,4}$/, "page must be a number")
    .optional(),
});

export const giniflowOutsideRemoveSchema = z.object({
  kind: z.enum(["order", "case"]),
  ref: z.string().trim().min(1).max(64),
  reason: z
    .string()
    .trim()
    .min(3, "Say why this entry is being deleted (at least 3 characters)")
    .max(300, "Keep the reason under 300 characters"),
});

const labTarget = {
  kind: z.enum(["order", "case"]),
  ref: z.string().trim().min(1).max(64),
};

const wellFormedOrder = (value) =>
  value.kind === "case" || z.string().uuid().safeParse(value.ref).success;

const ORDER_REF_ERROR = { message: "Invalid order id", path: ["ref"] };

export const giniflowLabTargetSchema = z
  .object(labTarget)
  .passthrough()
  .refine(wellFormedOrder, ORDER_REF_ERROR);

export const giniflowLabRouteSchema = z
  .object({
    ...labTarget,
    side: z.enum(LAB_SIDES),
    testIds: z.array(z.string().uuid()).max(100).optional(),
    reason: z
      .string()
      .trim()
      .min(3, "Say why the lab is being changed (at least 3 characters)")
      .max(300, "Keep the reason under 300 characters"),
  })
  .refine(wellFormedOrder, ORDER_REF_ERROR);

export const giniflowLabSplitSchema = z.object({
  testIds: z.array(z.string().uuid()).min(1, "Pick the tests to move to a separate card").max(100),
  room: z.enum(["collection", "processing"]).nullish(),
});

export const giniflowLabAttachmentSchema = z.object({
  side: z.enum(LAB_SIDES),
  base64: z.string().min(1, "Choose a file to upload"),
  fileName: z.string().max(200).optional(),
  mediaType: z.string().max(120).optional(),
});

export const giniflowLabAttachmentReplaceSchema = giniflowLabAttachmentSchema.omit({ side: true });

export const giniflowLabAttachmentRemoveSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, "Say why this report is being deleted (at least 3 characters)")
    .max(300, "Keep the reason under 300 characters"),
});

export const giniflowStationQuerySchema = z.object({
  group: stationGroup,
  room: z.enum(["collection", "processing"]).optional(),
  q: z.string().trim().max(60).optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .optional(),
});

export const labPatientSearchSchema = z.object({
  q: z.string().trim().min(3, "Type at least 3 characters").max(60),
});

const HOME_REPORT_DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dates must be YYYY-MM-DD");
const istToday = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
const wholeNumber = (label, max) =>
  z.coerce
    .number({ message: `${label} must be a whole number` })
    .int(`${label} must be a whole number`)
    .min(1, `${label} must be at least 1`)
    .max(max, `${label} can be at most ${max}`);

const withReportRange = (schema) =>
  schema
    .transform((v) => ({
      ...v,
      from: v.from || v.to || istToday(),
      to: v.to || v.from || istToday(),
    }))
    .refine((v) => v.from <= v.to, {
      message: "The start date must be on or before the end date",
    })
    .refine((v) => (new Date(v.to) - new Date(v.from)) / 86400000 <= 366, {
      message: "Choose a range of at most one year",
    });

export const homeCollectionsQuerySchema = withReportRange(
  z.object({
    from: HOME_REPORT_DAY.optional(),
    to: HOME_REPORT_DAY.optional(),
    site: z.enum(["home", "ghm", "pending"]).optional(),
    collectorId: wholeNumber("Collector", 2147483647).optional(),
    q: z.string().trim().max(100).optional(),
    page: wholeNumber("Page", 100000).optional(),
    pageSize: wholeNumber("Page size", 100).optional(),
    sort: z
      .enum([
        "date_desc",
        "date_asc",
        "patient_asc",
        "patient_desc",
        "collected_desc",
        "collected_asc",
      ])
      .optional(),
  }),
);

const realReportDay = HOME_REPORT_DAY.refine(
  (d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d,
  "Choose a real date",
);

export const machineReportQuerySchema = withReportRange(
  z.object({
    from: realReportDay.optional(),
    to: realReportDay.optional(),
    machine: z
      .string()
      .max(400)
      .transform((text) => [
        ...new Set(
          text
            .split(",")
            .map((id) => id.trim())
            .filter(Boolean),
        ),
      ])
      .transform((ids) => (ids.length ? ids : undefined))
      .optional(),
    q: z.string().trim().max(100).optional(),
    page: wholeNumber("Page", 100000).optional(),
    pageSize: wholeNumber("Page size", 100).optional(),
  }),
);

export const giniflowSearchQuerySchema = z.object({
  q: z.string().trim().min(2, "search needs at least 2 characters").max(60),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .optional(),
});

// Vitals are clinical numbers: reject anything outside a physiologically
// plausible range rather than storing a typo that a doctor may later act on.
export const giniflowVitalsSkipSchema = z.object({
  reason: z.string().trim().min(3, "Say why vitals were not taken").max(300),
});

export const giniflowVitalsSchema = z.object({
  weight: z.number().min(1).max(400).nullish(),
  height: z.number().min(30).max(260).nullish(),
  bpSys: z.number().int().min(50).max(300).nullish(),
  bpDia: z.number().int().min(20).max(200).nullish(),
  bpStandingSys: z.number().int().min(50).max(300).nullish(),
  bpStandingDia: z.number().int().min(20).max(200).nullish(),
  waist: z.number().min(30).max(250).nullish(),
  bodyFat: z.number().min(2).max(75).nullish(),
  pulse: z.number().int().min(20).max(250).nullish(),
  spo2: z.number().int().min(50).max(100).nullish(),
  temp: z.number().min(90).max(115).nullish(),
  source: z.enum(["manual", "voice"]).default("manual"),
});

// An order can be settled by cash, by a claim, or by both at once, so the
// amounts are optional: absent means "the whole outstanding balance", which is
// what keeps the common full-payment case a single tap with no form.
export const giniflowPaymentSchema = z.object({
  method: z
    .enum(["paid", "insurance_claim", "split", "claim_approved", "claim_rejected"])
    .default("paid"),
  amountPaid: z.coerce.number().positive().max(10000000).optional(),
  amountClaimed: z.coerce.number().positive().max(10000000).optional(),
  insurer: z.string().trim().max(120).optional(),
  policyNo: z.string().trim().max(60).optional(),
  claimNo: z.string().trim().max(60).optional(),
  note: z.string().trim().max(500).optional(),
  // The version the desk was looking at — a stale one means the order moved
  // under them and the write is refused rather than applied twice. Required for
  // anything that moves money: without it a repeated POST (a stale browser tab,
  // a retried request) collects the same amount again, which is the whole reason
  // the column exists.
  version: z.coerce.number().int().min(0).optional(),
  confirmNotOnBill: z.boolean().optional(),
});

export const giniflowPaymentSchemaChecked = giniflowPaymentSchema.superRefine((v, ctx) => {
  if (["paid", "split", "insurance_claim"].includes(v.method) && v.version === undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["version"],
      message: "Reload the payments list and try again — this request is missing its order version",
    });
  }
});

// The journey reception builds at check-in. Steps arrive as the desk left them —
// order is the array order — and a step with no catalog id is one they typed
// themselves, which the catalog was never going to cover.
const giniflowStepSchema = z.object({
  catalogId: z.string().trim().max(60).nullish(),
  name: z.string().trim().min(1).max(120),
  minutes: z.coerce.number().int().min(0).max(600).default(0),
  station: z.string().trim().max(120).nullish(),
  role: z.string().trim().max(60).nullish(),
  staffId: z.union([z.string(), z.number()]).nullish(),
  staffName: z.string().trim().max(120).nullish(),
  // Kept, not stripped: "the desk added this at the desk" is the one thing the
  // template cannot tell you afterwards.
  source: z.enum(["template", "added", "custom", "auto"]).optional(),
  // The tests the desk picked against a Blood Sample step. Names from the test
  // catalogue — the service prices them and refuses any it cannot find, so an
  // unknown name is a 400 and never a silent ₹0 order.
  tests: z.array(z.string().trim().min(1).max(120)).max(30).optional(),
  billedIn: z.literal("healthray").optional(),
  billedTests: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(120),
        amount: z.coerce.number().min(0).max(1000000).default(0),
      }),
    )
    .max(30)
    .optional(),
});

export const giniflowHealthrayBillQuerySchema = z.object({
  patientId: z.coerce.number().int().positive().max(MAX_RECORD_ID),
});

export const giniflowHistoryTestsQuerySchema = giniflowHealthrayBillQuerySchema.extend({
  visitId: z.string().uuid().optional(),
});

// Results the lab types in. A value is a number or a word ("Positive"), and a
// row with neither is not a result — the service drops those rather than writing
// an empty line onto a patient's record.
const labResultRows = z
  .array(
    z.object({
      testId: z.union([z.string().regex(/^\d{1,18}$/), z.number().int().positive()]).nullish(),
      testName: z.string().trim().min(1).max(120),
      // One box on the form, two kinds of result. A number is a number; a
      // blank is nothing; anything else is a word ("Positive", "Non-reactive")
      // and belongs in result_text — where it can be read but not trended.
      // Coercing first would turn both a blank and a word into 0, which is a
      // real value on a patient's record and would be flagged LOW.
      value: z
        .preprocess(
          (v) => {
            if (v === null || v === undefined) return null;
            const raw = String(v).trim();
            if (raw === "") return null;
            return Number.isFinite(Number(raw)) ? Number(raw) : raw;
          },
          z.union([z.number(), z.string().max(120), z.null()]),
        )
        .optional(),
      valueText: z.string().trim().max(120).nullish(),
      unit: z.string().trim().max(40).nullish(),
      refRange: z.string().trim().max(500).nullish(),
      panelName: z.string().trim().max(120).nullish(),
    }),
  )
  .max(120);

const labResultIds = z.array(z.number().int().positive()).max(120);

export const giniflowLabResultsSchema = z
  .object({
    panelName: z.string().trim().max(120).optional(),
    rows: labResultRows,
    cleared: z.array(z.string().trim().min(1).max(120)).max(120).optional(),
    clearedIds: labResultIds.optional(),
    draftVersion: z.string().uuid().nullish(),
  })
  .refine((b) => b.rows.length + (b.cleared?.length ?? 0) + (b.clearedIds?.length ?? 0) > 0, {
    message: "Nothing to save — type a value or clear one",
    path: ["rows"],
  });

export const labPrintSettingsSchema = z.strictObject({
  fontSize: z.number().min(LAB_REPORT_LIMITS.FONT_SIZE.min).max(LAB_REPORT_LIMITS.FONT_SIZE.max),
  letterhead: z.boolean(),
  pageNumbers: z.boolean(),
  finalBy: z.boolean(),
  printedBy: z.boolean(),
  sectionLines: z.boolean(),
  subcategories: z.boolean().optional(),
  subcategoryLines: z.boolean().optional(),
  qr: z.boolean(),
  signature: z.boolean(),
  signedBy: z.boolean(),
  newPagePerTest: z.boolean(),
});

export const labPrintSchema = z.strictObject({
  tests: z.array(z.string().trim().min(1).max(200)).min(1, "Pick at least one test").max(120),
  values: z.enum(LAB_PRINT_VALUES).default("all"),
  leaveOut: z
    .array(
      z.strictObject({
        test: z.string().trim().min(1).max(200),
        result: z.string().trim().min(1).max(300),
      }),
    )
    .max(1000)
    .default([]),
  settings: labPrintSettingsSchema,
});

export const labPrintCopySchema = labPrintSchema
  .omit({ values: true })
  .extend({ again: z.boolean().default(false) });

export const labApproveSchema = z.object({
  rows: labResultRows,
  only: z
    .array(labResultRows.element.pick({ testId: true, testName: true, panelName: true }))
    .min(1, "Tick at least one value to approve")
    .max(120)
    .nullish(),
  clearedIds: labResultIds.default([]),
  machineIds: labResultIds.default([]),
  draftVersion: z.string().uuid().nullish(),
  fingerprint: z.string().trim().max(80).nullish(),
  overrideReason: z
    .string()
    .trim()
    .min(3, "Say why these alarmed values are safe to approve")
    .max(300)
    .nullish(),
});

export const giniflowCheckinSchema = z.object({
  visitTypeId: z.string().trim().max(60).nullish(),
  steps: z.array(giniflowStepSchema).max(40).default([]),
  sendWhatsapp: z.boolean().default(false),
});

export const giniflowArrivalBillPreviewSchema = z.strictObject({
  visitTypeId: z.string().trim().max(60).nullish(),
  steps: z.array(giniflowStepSchema).max(40).default([]),
  skip: z.array(z.string().uuid()).max(50).default([]),
  add: z.array(z.number().int().positive()).max(30).default([]),
  remove: z.array(z.number().int().positive()).max(30).default([]),
});

export const giniflowArrivalBillSchema = z.strictObject({
  skip: z.array(z.string().uuid()).max(50).default([]),
  alreadyPaid: z
    .array(
      z.strictObject({
        itemId: z.coerce.number().int().positive(),
        source: z.enum(["healthray", "prepaid"]),
        reference: z.string().trim().max(60).nullish(),
      }),
    )
    .max(50)
    .default([]),
  mode: z.enum(["cash", "card", "upi"]).nullish(),
  reference: z.string().trim().max(60).nullish(),
  upiApp: z.enum(UPI_APPS).nullish(),
  split: z
    .array(
      z.strictObject({
        mode: z.enum(["cash", "card", "upi"]),
        amount: z.number().int().positive(),
        reference: z.string().trim().max(60).nullish(),
        upiApp: z.enum(UPI_APPS).nullish(),
      }),
    )
    .max(8)
    .default([]),
  extraToDeposit: z.boolean().default(false),
  add: z.array(z.number().int().positive()).max(30).default([]),
  remove: z.array(z.number().int().positive()).max(30).default([]),
  expectedTotal: z.number().int().min(0),
});

export const giniflowJourneyStepSchema = giniflowStepSchema;

export const giniflowStepStatusSchema = z.object({
  status: z.enum(["pending", "in_progress", "done", "skipped"]),
});

export const giniflowJourneyOrderSchema = z.object({
  stepIds: z.array(z.string().uuid()).min(1).max(40),
});

export const giniflowVisitTypeSchema = z.object({
  visitTypeId: z.string().trim().min(1).max(60),
});

export const giniflowConsultChoiceSchema = z.object({
  choice: z.enum(
    DESK_CONSULT_CHOICES.map((c) => c.value),
    {
      message: "must be Chief Consultant Only or Both.",
    },
  ),
});

// The Behind panel: a day, and optionally one station to narrow to. The station
// is validated against the shared list rather than accepted as free text, so a
// typo is a 400 and never a silently empty panel.
export const giniflowBehindQuerySchema = giniflowDateQuerySchema.extend({
  station: z
    .enum(["reception", "vitals", "lab", "lab_results", "machine", "xray", "echo"])
    .optional(),
});

// Reception's arrivals tab: the same day + optional search shape the board's
// own search uses, so a receptionist's query behaves identically on both screens.
export const giniflowArrivalsQuerySchema = giniflowDateQuerySchema.extend({
  q: z.string().trim().max(60).optional(),
});

export const giniflowReceptionQueueQuerySchema = giniflowArrivalsQuerySchema;

// Cancelling is visible to every other station, so it has to say why — the same
// rule blocking a visit has.
export const giniflowCancelSchema = z.object({
  reason: z.string().trim().min(2, "a cancellation needs a reason").max(200),
});

export const homeSampleRecordSchema = z.object({
  brief: z.boolean().optional(),
  sample: z.enum(["collected", "not_collected"]),
  collectedTime: z.string().trim().max(5).nullish(),
  collectedBy: z.string().trim().max(60).nullish(),
  payment: z.enum(["paid", "pending"]).nullish(),
  amount: z.coerce.number().nullish(),
  mode: z.enum(["cash", "upi", "card"]).nullish(),
  note: z.string().max(HOME_NOTE_MAX).nullish(),
});

export const labSiteSchema = z.object({
  site: z.enum(["home", "ghm"], { message: "Choose 🏥 At GHM or 🏠 Home collection" }),
  atCheckIn: z.boolean().optional(),
});

const followupReason = z
  .string()
  .trim()
  .min(REASON_MIN, "Write the reason — at least 3 characters")
  .max(REASON_MAX);

export const careFollowupListSchema = z.object({
  status: z.enum([...FOLLOWUP_STATUSES.map((s) => s.value), "all"]).optional(),
  call: z.enum(CALL_FILTER_VALUES).optional(),
  kind: z.enum(Object.keys(FOLLOWUP_KIND_GROUPS)).optional(),
  availability: z.enum(["in_house", "outsourced", "not_available", "unknown"]).optional(),
  specialty: z.string().trim().max(60).optional(),
  due: z.enum(["overdue", "week"]).optional(),
  q: z.string().trim().max(80).optional(),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
});

export const careFollowupCallSchema = z.object({
  call_status: z.string().trim().min(1, "Choose how the call went").max(40),
  note: z.string().trim().max(500).nullish(),
});

export const careFollowupCloseSchema = z.object({
  status: z.enum(
    CLOSE_OUTCOMES.map((o) => o.value),
    { message: "Choose an outcome" },
  ),
  reason: followupReason,
});

export const careFollowupBookedSchema = z.object({
  appointment_id: z.coerce.number().int().positive().max(MAX_RECORD_ID),
});

export const careFollowupReopenSchema = z.object({ reason: followupReason });

export const careFollowupPendingSchema = z.object({ reason: followupReason });

export const careHoldDoneSchema = z.object({
  decision: z.enum(
    HOLD_DECISIONS.map((d) => d.value),
    { message: "Choose what was decided for the referral" },
  ),
  note: z
    .string()
    .trim()
    .max(HOLD_NOTE_MAX, `Keep the note under ${HOLD_NOTE_MAX} characters`)
    .optional()
    .nullable(),
});

export const careHoldSkipSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(HOLD_NOTE_MIN, "Say why the patient goes on without the Care Coordinator")
    .max(HOLD_NOTE_MAX, `Keep the reason under ${HOLD_NOTE_MAX} characters`),
});

export const careFollowupDaySchema = z.object({
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date")
    .refine(
      (day) => day <= new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10),
      "Choose today or an earlier date",
    ),
});

export const giniflowWalkInSchema = z.object({
  patientId: z.coerce.number().int().positive().max(MAX_RECORD_ID),
  appointmentId: z.coerce.number().int().positive().max(MAX_RECORD_ID).nullish(),
  force: z.boolean().optional(),
});

const homeCollectionFields = {
  site: z.enum(["home", "ghm"]).nullish(),
  collectedAt: z.string().max(40).nullish(),
  alsoOthers: z.boolean().optional(),
};

export const giniflowSampleSchema = z.object({
  to: z.enum([
    "paid",
    "drawing",
    "sample_collected",
    "sent_outside",
    "sample_sent",
    "sample_received",
    "processing",
    "results_ready",
    "uploaded",
  ]),
  room: z.enum(["collection", "processing"]).nullish(),
  reportUrl: z.string().url().max(2000).nullish(),
  thenBreak: z.boolean().optional(),
  ...homeCollectionFields,
});

// Confirm-and-attribute on a HealthRay-owned case. The DB CHECK still permits
// the retired "chased" value; nothing writes it, and dropping a constraint on
// production to remove a word is not worth the migration.
export const giniflowLabCaseActionSchema = z.object({
  // Straight off the ladder. Listed by hand this enum fell a step behind twice —
  // and because validation runs before the room gate, a verb missing here reads
  // as a malformed request rather than as a refusal, which sends whoever is
  // debugging it looking in the wrong place.
  action: z.enum(CASE_ACTION_VERBS),
  room: z.enum(["collection", "processing"]).nullish(),
  note: z.string().max(500).nullish(),
  undo: z.boolean().optional(),
  thenBreak: z.boolean().optional(),
  ...homeCollectionFields,
});

export const giniflowReportSchema = z.object({
  base64: z.string().min(1),
  fileName: z.string().max(200).optional(),
  mediaType: z.string().max(120).optional(),
  confirmAdditional: z.boolean().optional(),
  replace: z.boolean().optional(),
});

export const giniflowPlanSchema = z.object({
  plan: z.string().max(20000),
  source: z.enum(["typed", "voice"]).default("typed"),
});

// Reading the MO's own plan back to point at the test chips and the suggestion
// form. Nothing is written, so the body is just the text on screen — which may
// be ahead of what autosave has stored.
// A notice the coordinator sends to a station. Free text, because "you are the
// bottleneck" is a sentence and not a status — but capped, since it lands in a
// banner on a wall display.
export const giniflowNoticeSchema = z.object({
  stations: z.array(z.string().min(1).max(40)).min(1).max(10),
  text: z.string().min(1).max(280),
});

export const giniflowPlanExtractSchema = z.object({
  plan: z.string().min(1).max(20000),
});

export const giniflowProposalSchema = z.object({
  medicineName: z.string().min(1).max(200),
  fromDose: z.string().max(100).nullish(),
  toDose: z.string().max(100).nullish(),
  reason: z.string().max(500).nullish(),
  changeType: z.enum(["continued", "changed", "new", "stopped", "paused"]).default("changed"),
});

export const giniflowSuggestionSaveSchema = z.object({
  value: z.union([
    z.string().max(4000),
    z.array(z.record(z.string(), z.any())).max(30),
    z.record(z.string(), z.any()),
    z.null(),
  ]),
});

export const giniflowSuggestionDecisionSchema = z.object({
  status: z.enum(["accepted", "edited", "dismissed"]),
  value: z
    .union([
      z.string().max(4000),
      z.array(z.record(z.string(), z.any())).max(30),
      z.record(z.string(), z.any()),
    ])
    .optional(),
  note: z.string().max(300).nullish(),
});

// The MO queue also searches, and the search runs in Postgres — see QUEUE_SQL.
export const giniflowMoQueueQuerySchema = giniflowDateQuerySchema.extend({
  q: z.string().trim().max(60).optional(),
});

// A test the consultant types in because the catalogue has never heard of it.
export const giniflowCatalogTestSchema = z.object({
  name: z.string().trim().min(2, "A test needs a name").max(120),
  gloss: z.string().trim().max(160).nullish(),
  category: z.enum(TEST_CATEGORIES).nullish(),
});

export const giniflowCatalogTestPatchSchema = z
  .object({
    price: z.number().min(0).max(1000000).nullish(),
    gloss: z.string().trim().max(160).nullish(),
    isActive: z.boolean().nullish(),
    category: z.enum(TEST_CATEGORIES).nullish(),
  })
  .refine((v) => v.price != null || v.gloss != null || v.isActive != null || v.category != null, {
    message: "Nothing to change",
  });

export const giniflowFloorSettingSchema = z.object({
  value: z.boolean(),
});

const followUpLimit = z.union([z.number().int().min(1).max(10000), z.null()]);

const followUpLimitPair = z.object({
  allowedPerDay: followUpLimit,
  maxPerDay: followUpLimit,
});

export const homeCollectionLimitsSchema = followUpLimitPair.strict();

export const giniflowFollowUpLimitsSchema = followUpLimitPair.extend({
  online: followUpLimitPair.optional(),
});

// A test this patient needs that the clinic list does not have. It rides on the
// ORDER, not the catalogue: one patient's ultrasound is not a test every other
// patient should be offered.
export const giniflowCustomTestSchema = z.object({
  name: z.string().trim().min(2, "A test needs a name").max(120),
  price: z.number().min(0).max(1000000).nullish(),
});

export const giniflowOrderTestsSchema = z
  .object({
    urgency: z.enum(["today", "tomorrow", "next_visit"]),
    tests: z.array(z.string().min(1).max(120)).max(40).optional(),
    customTests: z.array(giniflowCustomTestSchema).max(10).optional(),
    note: z.string().trim().max(TEAM_NOTE_MAX).optional(),
  })
  .refine((v) => (v.tests?.length || 0) + (v.customTests?.length || 0) > 0, {
    message: "No tests selected",
  });

export const giniflowWorkupDraftSchema = z.object({
  picked: z.array(z.string().min(1).max(120)).max(200),
  custom: z.array(giniflowCustomTestSchema).max(40),
  urgency: z.enum(["today", "tomorrow", "next_visit"]),
  teamNote: z.string().max(TEAM_NOTE_MAX),
  diagnosis: z.object({
    name: z.string().max(500),
    status: z.string().max(60),
  }),
});

export const giniflowOrderNoteSchema = z.object({
  note: z.string().trim().max(TEAM_NOTE_MAX),
});

export const giniflowTestsDueDecisionSchema = z
  .object({
    order: z.array(z.enum(TESTS_DUE_KEYS)).max(TESTS_DUE_KEYS.length).default([]),
    decline: z.array(z.enum(TESTS_DUE_KEYS)).max(TESTS_DUE_KEYS.length).default([]),
    urgency: z.enum(["today", "tomorrow", "next_visit"]).nullable().optional(),
  })
  .refine((v) => v.order.length + v.decline.length > 0, {
    message: "Choose the tests to order or decline",
  })
  .refine((v) => !v.order.length || v.urgency, {
    message: "Choose when the tests are for",
  });

export const giniflowBackForTestsSchema = z
  .object({
    tests: z.array(z.string().min(1).max(120)).max(40).optional(),
    customTests: z.array(giniflowCustomTestSchema).max(10).optional(),
  })
  .refine((v) => (v.tests?.length || 0) + (v.customTests?.length || 0) > 0, {
    message: "No tests selected",
  });

// The specialist's reply (brief §4.7). `medicines` is the return leg: what the
// specialist started, written to `medications` as external.
export const giniflowReferralResponseSchema = z.object({
  note: z.string().max(4000).nullish(),
  complete: z.boolean().optional(),
  medicines: z
    .array(
      z.object({
        medicineName: z.string().min(1).max(200),
        dose: z.string().max(100).nullish(),
        frequency: z.string().max(60).nullish(),
        // Validated against the card's own slot keys: a medicine filed under a
        // slot the card does not draw would silently vanish into "Timing not
        // set" — the exact failure this vocabulary was shared to prevent.
        timingCategory: z.enum(MED_SLOT_KEYS).nullish(),
        timing: z.string().max(120).nullish(),
      }),
    )
    .max(20)
    .optional(),
});

export const giniflowSlaUpdateSchema = z.object({
  budgets: z
    .array(
      z.object({
        station: z.string().min(1),
        budgetMinutes: z.number().int().positive().max(600),
        // Per-category budgets (brief §3, Phase 4). Keys are validated against
        // the shared category vocabulary rather than left open: a typo would
        // store a budget nothing ever reads, which is worse than a refusal.
        // partialRecord, not record: z.record over an enum in Zod 4 demands
        // EVERY key, so overriding one category would have required sending all
        // five. Overriding one is the normal case.
        categoryOverrides: z
          .partialRecord(z.enum(CATEGORIES), z.number().int().positive().max(600))
          .nullish(),
      }),
    )
    .min(1),
});

// The reason is optional, unlike a block's (GF-18): an urgent patient is often
// self-evident at the desk, and a required sentence would only produce empty
// ones. It is dropped when the priority returns to normal.
const queryList = (item) =>
  z.preprocess(
    (value) =>
      value === undefined || value === ""
        ? undefined
        : (Array.isArray(value) ? value : String(value).split(","))
            .map((v) => String(v).trim())
            .filter(Boolean),
    z.array(item).max(50).optional(),
  );

const clockTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter the time as HH:MM, for example 09:30")
  .optional();

export const giniflowTokenQuerySchema = giniflowDateQuerySchema.extend({
  doctor: queryList(z.coerce.number().int().positive()),
  from: clockTime,
  to: clockTime,
  q: z.string().trim().max(100).optional(),
});

export const giniflowTokenSchema = z.object({
  token: z
    .number({ invalid_type_error: "Enter the token as a whole number" })
    .int("Enter the token as a whole number")
    .min(TOKEN_MIN, `Enter a token from ${TOKEN_MIN} to ${TOKEN_MAX}`)
    .max(TOKEN_MAX, `Enter a token from ${TOKEN_MIN} to ${TOKEN_MAX}`)
    .nullable(),
});

export const queueStageSchema = z.object({ stage: z.enum(QUEUE_STAGES) });

export const queuePlaceSchema = z.object({ beforeVisitId: z.string().uuid().nullable() });

export const giniflowPrioritySchema = z.object({
  priority: z.enum(["urgent", "high", "normal"]),
  reason: z.string().trim().max(200).nullish(),
});

// The column's full order, top to bottom. A cap keeps a malformed client from
// sending an unbounded array into the UNNEST — no real column holds 200 people.
export const giniflowReorderSchema = z.object({
  visitIds: z.array(z.string().uuid()).min(1).max(200),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .optional(),
});

// The lab track is not a point in the chain, so it is not a drop target. The
// service checks column adjacency on top of this: the enum says which columns
// exist, not which of them this patient may be moved to.
export const giniflowMoveSchema = z.object({
  column: z.enum(["checked_in", "vitals", "sd", "wait_doctor", "doctor", "pharmacy", "done"]),
});

// ── Gini Flow · consultant station (docs/gini-flow/13-CONSULTANT-STATION-PLAN.md)
export const giniflowDoctorQueueQuerySchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .optional(),
  // "mine" is the signed-in consultant's own patients; "all" is every
  // consultant's, for the day one clinician covers another's list.
  scope: z.enum(["mine", "all"]).optional(),
  q: z.string().trim().max(60).optional(),
});

// Goals are structured rather than prose: they are what the NEXT visit's
// in-control / worse classifier measures against, so they must be readable by a
// machine as well as by the patient.
export const giniflowComplaintSchema = z.object({
  label: z.string().trim().min(1, "Enter a complaint").max(200),
});

export const giniflowAdviceSchema = z.object({
  advice: z.string().max(4000).nullish(),
});

export const giniflowRxTextSchema = z.object({
  text: z.string().max(4000, "Keep this under 4000 characters").nullish(),
});

export const giniflowHistorySchema = z.object({
  history: z.string().max(4000).nullish(),
});

const onlineConsultFields = {
  onlineConsultDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the online consultation date")
    .nullish(),
  onlineConsultNote: z
    .string()
    .max(300, "Keep the online consultation instructions under 300 characters")
    .nullish(),
};

export const giniflowCarePlanSchema = z.object({
  treatment: z.string().max(4000).nullish(),
  lifestyle: z.string().max(4000).nullish(),
  internalNote: z.string().max(4000).nullish(),
  nextVisitDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .nullish(),
  nextVisitInterval: z.string().max(40).nullish(),
  goals: z
    .array(
      z.object({
        test: z.string().min(1).max(60),
        target: z.string().min(1).max(40),
        unit: z.string().max(20).optional(),
      }),
    )
    .max(12)
    .optional(),
  smbg: z.boolean().optional(),
  needsAdmission: z.boolean().optional(),
  monitoringNote: z
    .string()
    .max(300, "Keep monitoring instructions under 300 characters")
    .nullish(),
  labAtGini: z.boolean().nullish(),
  labTestDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .nullish(),
  ...onlineConsultFields,
  source: z.enum(["typed", "voice"]).optional(),
});

// A rejection needs a reason for the same reason a block does (GF-18): the MO
// who proposed the change has to be able to see why it was turned down.
export const giniflowProposalDecisionSchema = z
  .object({
    status: z.enum(["approved", "adjusted", "rejected"]),
    adjustedDose: z.string().max(80).nullish(),
    note: z.string().max(300).nullish(),
  })
  .refine((v) => v.status !== "rejected" || (v.note && v.note.trim()), {
    message: "Rejecting a proposal needs a reason",
    path: ["note"],
  })
  .refine((v) => v.status !== "adjusted" || (v.adjustedDose && v.adjustedDose.trim()), {
    message: "Adjusting a proposal needs the dose you want instead",
    path: ["adjustedDose"],
  });

// ── Gini Flow · consultant prescription (14-CONSULTANT-PRESCRIPTION-PLAN.md) ──
const TIMING_CATEGORY = z.enum([
  "fasting",
  "before_breakfast",
  "with_breakfast",
  "after_breakfast",
  "before_lunch",
  "with_lunch",
  "after_lunch",
  "evening",
  "before_dinner",
  "with_dinner",
  "after_dinner",
  "bedtime",
  "with_meals",
  "any_time",
  "sos",
  "weekly",
  "fortnightly",
]);

export const GINIFLOW_RX_LABELS = {
  medicineName: "Medicine name",
  timingCategories: "Timing",
  timingCategory: "Timing",
  timeOfDay: "Time of day",
  timesOfDay: "Time",
  reason: "Remarks",
  instructions: "Remarks",
  patientInstruction: "Patient instruction",
  prescriberName: "Prescribing doctor",
  sinceDate: "Since date",
};

const CLOCK_TIME = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "time must be HH:MM");

export const giniflowRxItemSchema = z.object({
  medicineName: z.string().trim().min(1).max(200),
  sourceMedicationId: z.number().int().positive().max(MAX_RECORD_ID).nullish(),
  pharmacyMatch: z.string().max(200).nullish(),
  composition: z.string().max(300).nullish(),
  dose: z.string().max(100).nullish(),
  previousDose: z.string().max(100).nullish(),
  frequency: z.string().max(60).nullish(),
  timing: z.string().max(100).nullish(),
  timingCategory: TIMING_CATEGORY.nullish(),
  timingCategories: z.array(TIMING_CATEGORY).max(TIMING_CATEGORY.options.length).nullish(),
  timeOfDay: CLOCK_TIME.nullish(),
  timesOfDay: z.array(CLOCK_TIME).max(8).nullish(),
  route: z.string().max(40).nullish(),
  form: z.string().max(60).nullish(),
  duration: z.string().max(60).nullish(),
  reason: z.string().max(300).nullish(),
  patientInstruction: z.string().max(400).nullish(),
  drugClass: z.string().max(100).nullish(),
  changeType: z.enum(["continued", "changed", "new", "stopped", "paused"]).optional(),
});

export const giniflowRxItemPatchSchema = giniflowRxItemSchema.partial();

// A pasted prescription, read back as draft rows. The cap matches
// planExtract's: a runaway guard, not a limit anyone meets.
export const giniflowRxPasteSchema = z.object({
  text: z.string().trim().min(1).max(6000),
});

// Approve · Adjust · Reject on a proposed row. `adjusted` is recorded by editing
// the row, not by sending it here, but it stays valid so a client can be
// explicit. A rejection carries its reason — the service refuses without one.
// "not asked" is a real answer, so it is a valid value — the service refuses to
// let it overwrite a recorded allergy, rather than the schema refusing to carry
// it (24-ADDENDUM-V11-PLAN.md §5.1).
export const giniflowAllergySchema = z.object({
  status: z.enum(["not_known", "none_known", "known"]),
  note: z.string().trim().max(300).nullish(),
});

// An override with no reason is not an override. The minimum is enforced in the
// service too — this is the form's copy of the rule, not the rule.
export const giniflowInteractionAckSchema = z.object({
  ruleKey: z.string().trim().min(1).max(120),
  reason: z.string().trim().min(4).max(300),
});

export const giniflowMoCloseSchema = z
  .object({
    interactionReason: z.string().trim().min(4).max(300).optional(),
  })
  .default({});

export const giniflowRxDecisionSchema = z.object({
  status: z.enum(["approved", "adjusted", "rejected"]),
  note: z.string().trim().max(500).nullish(),
});

export const giniflowRxPauseSchema = z
  .object({
    until: z.enum(["date", "next_visit", "indefinite"]).default("date"),
    weeks: z.number().int().min(1).max(52).nullish(),
    reason: z.string().trim().max(300).nullish(),
  })
  .refine((v) => v.until !== "date" || v.weeks, {
    message: "Choose how many weeks to hold the medicine for",
    path: ["weeks"],
  });

// Stopping a medicine is a clinical decision the pharmacy and the patient both
// see; it carries its reason for the same reason a block does (GF-18).
export const giniflowRxStopSchema = z.object({
  reason: z.string().trim().min(1, "Stopping a medicine needs a reason").max(300),
});

export const giniflowRxMoveSchema = z
  .object({
    direction: z.enum(["up", "down"], { message: "Choose up or down" }).optional(),
    toItemId: z.string().uuid({ message: "Choose a medicine to move next to" }).optional(),
  })
  .refine((body) => body.direction || body.toItemId, {
    message: "Choose up or down, or drop the medicine on another row",
  });

const rxOrderKeywords = z.array(z.string().trim().max(60)).max(200);

export const rxOrderRulesSchema = z.object({
  categories: z
    .array(
      z.object({
        id: z.string().trim().max(60).nullish(),
        label: z.string().trim().min(1, "Give every category a name").max(80),
        keywords: rxOrderKeywords,
      }),
    )
    .min(1, "Add at least one category")
    .max(40),
  classes: z
    .array(
      z.object({
        id: z.string().trim().max(60).nullish(),
        category: z.string().trim().min(1).max(60),
        label: z.string().trim().min(1, "Give every drug class a name").max(80),
        keywords: rxOrderKeywords,
      }),
    )
    .max(120),
  pins: z
    .array(
      z.object({
        medicine: z.string().trim().min(1, "Choose a medicine to pin").max(120),
        category: z.string().trim().min(1, "Choose a category for the pinned medicine").max(60),
        position: z.number().int().min(1).max(999),
      }),
    )
    .max(500),
});

export const giniflowRxFollowupSchema = z.object({
  action: z.enum(RX_FOLLOWUP_ACTIONS),
  remark: z.string().trim().min(1, "Add a remark").max(500),
});

export const giniflowRxFollowupManySchema = z.object({
  visitIds: z
    .array(z.string().uuid())
    .min(1, "Choose at least one patient")
    .max(300, "Mark at most 300 patients at a time"),
  action: z.enum(RX_FOLLOWUP_RESOLVES, { message: "Choose what happened" }),
  remark: z.string().trim().min(1, "Add a remark").max(500),
});

export const giniflowMedSearchQuerySchema = z.object({
  q: z.string().trim().min(2, "search needs at least 2 characters").max(80),
});

// The prescriber is required: an external medicine with no doctor behind it
// cannot be interaction-checked by a human later, and "someone prescribed this"
// is not a record.
export const giniflowExternalMedSchema = z.object({
  medicineName: z.string().trim().min(1).max(200),
  composition: z.string().max(300).nullish(),
  form: z.string().max(60).nullish(),
  dose: z.string().max(100).nullish(),
  frequency: z.string().max(60).nullish(),
  timing: z.string().max(100).nullish(),
  timingCategory: TIMING_CATEGORY.nullish(),
  timingCategories: z.array(TIMING_CATEGORY).max(TIMING_CATEGORY.options.length).nullish(),
  timeOfDay: CLOCK_TIME.nullish(),
  timesOfDay: z.array(CLOCK_TIME).max(8).nullish(),
  prescriberName: z.string().trim().min(1).max(120),
  prescriberSpecialty: z.string().max(120).nullish(),
  prescriberHospital: z.string().max(160).nullish(),
  sinceDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .nullish(),
  // What the outside prescriber is treating with it, in the patient's words.
  condition: z.string().max(200).nullish(),
  interactionFlag: z.string().max(300).nullish(),
  instructions: z.string().trim().max(300).nullish(),
});

// ── Pharmacy station (docs/gini-flow/16-PHARMACY-STATION-PLAN.md §8) ────────
// `not_given` carries the reason the not-collected report is built on, so it is
// required here rather than checked only at the counter.
export const giniflowDispenseSchema = z
  .object({
    status: z.enum(["given", "not_given", "partial"]).default("given"),
    reason: z.string().trim().max(300).nullish(),
    qtyNote: z.string().trim().max(120).nullish(),
  })
  .refine((v) => v.status !== "not_given" || !!v.reason, {
    message: "Say why the medicine was not given",
    path: ["reason"],
  });

// Ending a visit is irreversible under append-only rules, so the screen has to
// say so out loud — the same shape the board's Done drop uses (BQ-03).
export const giniflowDispenseAllSchema = z
  .object({ confirm: z.boolean() })
  .refine((v) => v.confirm === true, {
    message: "Confirm before ending the visit",
    path: ["confirm"],
  });

// Finalize is irreversible under append-only rules, so it is never a bare POST.
export const giniflowFinalizeSchema = z.object({
  confirm: z.literal(true, { errorMap: () => ({ message: "Finalize must be confirmed" }) }),
  interactionReason: z.string().trim().min(4).max(300).optional(),
});

export const giniflowRemoveOrderedTestSchema = z.object({
  testId: z.string().uuid("Pick the test to cancel").optional(),
  reason: z.enum(ORDERING_CANCEL_REASON_VALUES, {
    message: "Pick a reason for cancelling this test",
  }),
  note: z.string().trim().max(160).optional(),
});

export const giniflowRescheduleOrderSchema = z.object({
  urgency: z.enum(TEST_URGENCY_VALUES, { message: "Pick when these tests are needed" }),
});

export const giniflowConsultEditSaveSchema = z.object({
  reason: z.string().trim().max(300, "Keep the reason under 300 characters").optional(),
});

export const visitFollowUpSchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the follow-up date"),
    notes: z.string().max(1000).nullish(),
    appointment_id: z.coerce.number().int().positive().nullish(),
    labAtGini: z.boolean().default(false),
    labTestDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the lab test date")
      .nullish(),
  })
  .refine((b) => !b.labAtGini || !!b.labTestDate, {
    message: "Pick the lab test date",
    path: ["labTestDate"],
  });

export const giniflowEditNextVisitSchema = z.object({
  nextVisitDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .nullish(),
  nextVisitInterval: z.string().max(40).nullish(),
  labAtGini: z.boolean().nullish(),
  labTestDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .nullish(),
  ...onlineConsultFields,
});

export const homePlanQuerySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a valid date"),
  q: z.string().trim().max(100).optional(),
  sameDay: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  allDates: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});

export const homePlanPatchSchema = z
  .object({
    home_collection_note: z
      .string()
      .trim()
      .max(500, "Keep the remark under 500 characters")
      .optional(),
    address: z.string().trim().max(500, "Keep the address under 500 characters").optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });

const HOME_PLAN_DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a valid date");

export const homePlanDateSchema = z.object({ date: HOME_PLAN_DAY.nullable() }).strict();

export const homePlanVisitSchema = z.object({ date: HOME_PLAN_DAY }).strict();

export const homePlanRefusalSchema = z
  .object({
    refused: z.boolean(),
    reason: z.string().trim().max(300, "Keep the reason under 300 characters").optional(),
  })
  .strict();

export const homePlanCollectedSchema = z
  .object({
    collected: z.boolean(),
    collectedAt: z.string().max(40).optional(),
  })
  .strict();

export const ghmOnlineConsultSchema = z.object({
  date: onlineConsultFields.onlineConsultDate,
  note: onlineConsultFields.onlineConsultNote,
});

// ── Gini Flow · referrals (docs/gini-flow/19-REFERRALS-STATION-PLAN.md §4.2) ─
// The prototype's create form has no <form>, no name/id attributes, no required
// and no validation at all. Patient, specialty and reason are the three a letter
// cannot be written without, so they are the three this refuses to do without.
export const giniflowReferralQuerySchema = giniflowDateQuerySchema.extend({
  q: z.string().trim().max(60).optional(),
});

export const giniflowReferralSchema = z.object({
  visitId: z.string().uuid("Pick a patient from today's floor"),
  specialty: z.enum(SPECIALTY_VALUES),
  toDoctor: z.string().trim().max(120).nullish(),
  // The prototype omits this and then draws a "Send to doctor" button (§4.1).
  // Validated, because this number is what that button dials: an unchecked
  // string reached MSG91 and failed there, long after the desk had moved on.
  toDoctorPhone: z
    .string()
    .trim()
    .transform((v) => (v ? v.replace(/\D/g, "") : v))
    .refine((v) => !v || v.length === 10, "The specialist's number must be 10 digits")
    .nullish(),
  hospital: z.string().trim().max(160).nullish(),
  urgency: z.enum(URGENCY_VALUES).default("routine"),
  // Three prompts, not one. One box asking for everything produced prose with
  // no shape, which is how unrelated text reached a letter unnoticed.
  presentingComplaint: z.string().trim().max(2000).nullish(),
  reason: z.string().trim().min(3, "A referral needs a reason").max(4000),
  requestedAction: z.string().trim().max(2000).nullish(),
  // Never absent. A blank allergy field on a clinical document reads as "none"
  // to whoever receives it, so "nobody asked" has to be sayable.
  allergyStatus: z.enum(["none_known", "not_known", "known"]).default("not_known"),
  allergyNote: z.string().trim().max(300).nullish(),
  investigations: z.string().trim().max(1000).nullish(),
});

// The consultant's chip sends the specialty alone — the station fills in the
// doctor, hospital and phone later.
export const giniflowReferralChipSchema = z.object({
  specialty: z.enum(SPECIALTY_VALUES),
  urgency: z.enum(URGENCY_VALUES).default("routine"),
  reason: z.string().trim().max(4000).nullish(),
});

export const giniflowReferralLetterSchema = z.object({
  force: z.boolean().optional(),
});

export const giniflowReferralSendSchema = z.object({
  to: z.enum(["patient", "doctor"]).default("patient"),
  force: z.boolean().optional(),
});

export const giniflowReferralAppointmentSchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .refine((d) => !Number.isNaN(Date.parse(d)), "date is not a real date"),
  note: z.string().trim().max(500).nullish(),
});

// Closing the loop is the one irreversible action here, so it says so out loud —
// the same shape dispense-all and finalize use.
export const giniflowReferralCompleteSchema = z
  .object({ confirm: z.boolean() })
  .refine((v) => v.confirm === true, {
    message: "Confirm before closing this referral",
    path: ["confirm"],
  });

// ── Gini Flow · triage board (docs/gini-flow/18-TRIAGE-BOARD-PLAN.md §9) ─────
// The pipeline step names are the filter values: the bar's counts and the rows
// a step opens come from one registry, so a step's number and its list cannot
// drift apart.
export const giniflowTriageQuerySchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .optional(),
  filter: z.enum(TRIAGE_FILTERS).optional(),
  // A display filter for one doctor's morning list — it never changes an
  // assignment.
  doctorId: z.coerce.number().int().positive().max(MAX_RECORD_ID).optional(),
  q: z.string().trim().max(60).optional(),
});

// Both writes in one body, because the coordinator makes both in one gesture.
// `category: null` is meaningful rather than absent: it hands the row back to
// the auto engine, which is the only way to undo an override.
export const appointmentConsultantSchema = z.object({
  doctorId: z.coerce.number().int().positive().max(MAX_RECORD_ID),
});

export const giniflowConsultFeeQuerySchema = z.object({
  doctorId: z.coerce.number().int().positive().max(MAX_RECORD_ID),
});

export const billingConsultantChangeConfirmSchema = z.object({
  leftover: z.enum(["deposit", "refund"]).optional(),
  refund_mode: z.enum(["cash", "card", "upi"]).nullable().optional(),
  note: z.string().max(300).nullable().optional(),
});

export const billingConsultantChangeDismissSchema = z.object({
  note: z.string().trim().min(1, "Say why the bill stays as it is").max(300),
});

export const giniflowTriagePatchSchema = z
  .object({
    category: z.enum(CATEGORIES).nullable().optional(),
    assignedSdId: z.coerce.number().int().positive().max(MAX_RECORD_ID).nullable().optional(),
    assignedDoctorId: z.coerce.number().int().positive().max(MAX_RECORD_ID).nullable().optional(),
    rxMoId: z.coerce.number().int().positive().max(MAX_RECORD_ID).nullable().optional(),
  })
  .refine(
    (v) => "category" in v || "assignedSdId" in v || "assignedDoctorId" in v || "rxMoId" in v,
    "Nothing to change",
  );

export const giniflowReportReviewSchema = z.object({
  outcome: z.enum(["normal", "needs_consultant"]),
  note: z.string().trim().max(2000).optional().nullable(),
});

const rxColorSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(RX_COLOR_PATTERN, "Use a colour code like #0E2240");

// The fixed strip at the foot of every prescription. Empty strings are allowed
// and meaningful: they drop that line from the printed page.
export const prescriptionFooterSchema = z.object({
  serviceLines: z.array(z.string().trim().max(120)).max(4),
  appLine: z.string().trim().max(120),
  storeLine: z.string().trim().max(120),
  hospital: z
    .object({
      name: z.string().trim().max(120),
      address: z.string().trim().max(200),
      phone: z.string().trim().max(120),
    })
    .optional(),
  sectionOrder: z
    .array(z.enum(DEFAULT_RX_SECTION_ORDER))
    .max(DEFAULT_RX_SECTION_ORDER.length)
    .optional(),
  header: z
    .object({
      showLogo: z.boolean(),
      showName: z.boolean(),
      showAccreditation: z.boolean(),
      showCredentials: z.boolean(),
      tagline: z.string().trim().max(RX_HEADER_LIMITS.tagline),
      email: z.string().trim().max(RX_HEADER_LIMITS.email),
      website: z.string().trim().max(RX_HEADER_LIMITS.website),
      registration: z.string().trim().max(RX_HEADER_LIMITS.registration),
      color: rxColorSchema,
    })
    .partial()
    .optional(),
  footer: z
    .object({
      showNextVisit: z.boolean(),
      showAppLogo: z.boolean(),
      note: z.string().trim().max(RX_FOOTER_LIMITS.note),
      color: rxColorSchema,
    })
    .partial()
    .optional(),
});

export const prescriptionPreviewSchema = prescriptionFooterSchema.extend({
  parameters: z
    .array(
      z.object({ key: z.string().max(60), label: z.string().max(60), unit: z.string().max(20) }),
    )
    .max(100)
    .optional(),
});
export const patientAppUnlinkSchema = z.object({
  patientId: z.coerce.number().int().positive().max(MAX_RECORD_ID),
  source: z.enum(["hospital", "app"]),
  memberId: z.string().trim().min(1).max(64),
  reason: z.string().trim().min(3).max(500),
  requestedBy: z.string().trim().min(2).max(200),
});

export * from "./labReportLayout.js";
export * from "./billing.js";
export * from "./patientHistory.js";
export * from "./billingReports.js";
export * from "./pharmacyStock.js";
export * from "./pharmacyVendors.js";
export * from "./pharmacyMedicines.js";
export * from "./pharmacyLocations.js";
export * from "./pharmacySettings.js";
export * from "./pharmacyPurchases.js";
export * from "./pharmacyBills.js";
export * from "./pharmacyDepartments.js";
export * from "./notifications.js";

const cancelTargetSchema = z.strictObject({
  orderId: z.string().trim().max(64).optional(),
  testId: z.string().trim().max(64).nullish(),
  caseNo: z.string().trim().max(40).optional(),
  patientId: z
    .union([z.number().int().positive().max(MAX_RECORD_ID), z.string().regex(/^\d{1,10}$/)])
    .optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  testName: z.string().trim().min(1).max(200).optional(),
});

const cancelChargeFields = {
  charge_type: z.enum(["percent", "fixed"]),
  charge_value: z.union([z.number().min(0).max(100000), z.string().trim().max(12)]),
  note: z.string().trim().max(500),
};

export const testCancelRequestSchema = z.strictObject({
  target: cancelTargetSchema,
  reason_code: z.string().trim().max(40),
  note: z.string().trim().max(300).optional(),
});

export const testCancelApproveSchema = z.strictObject(cancelChargeFields);

export const testCancelRejectSchema = z.strictObject({ note: z.string().trim().max(500) });

export const reportReleaseRequestSchema = z.strictObject({
  visit_id: z.string().uuid("Choose a valid visit"),
  reason: z
    .string()
    .trim()
    .min(1, "Write why the report should be released before payment")
    .max(500, "Keep the reason under 500 characters"),
});

export const reportReleaseApproveSchema = z.strictObject({
  note: z.string().trim().max(500, "Keep the note under 500 characters").optional(),
});

export const reportReleaseRejectSchema = z.strictObject({
  note: z
    .string()
    .trim()
    .min(1, "Write why the release is rejected")
    .max(500, "Keep the note under 500 characters"),
});

export const testCancelNowSchema = z.strictObject({
  target: cancelTargetSchema,
  reason_code: z.string().trim().max(40),
  ...cancelChargeFields,
  request_note: z.string().trim().max(300).optional(),
});

const workupText = z.string().max(WORKUP_TEXT_MAX, `Keep this under ${WORKUP_TEXT_MAX} characters`);
const workupNote = z
  .string()
  .max(WORKUP_NOTE_MAX, `Keep notes under ${WORKUP_NOTE_MAX} characters`);

const workupExamEntry = (item) => {
  if (item.kind === "grade")
    return z.strictObject({
      value: z.enum(ACANTHOSIS_GRADES).nullish(),
      note: workupNote.nullish(),
    });
  if (item.kind === "jvp")
    return z.strictObject({
      value: z.enum(JVP_VALUES.map((v) => v.id)).nullish(),
      note: workupNote.nullish(),
    });
  if (item.kind === "scale")
    return z.strictObject({
      state: z.enum(scaleStates(item)).nullish(),
      note: workupNote.nullish(),
    });
  return z.strictObject({
    state: z.enum(EXAM_FINDING_STATES.map((s) => s.id)).nullish(),
    note: workupNote.nullish(),
  });
};

export const newPatientWorkupSaveSchema = z
  .object({
    appointment_id: z.coerce.number().int().positive().max(MAX_RECORD_ID).nullish(),
    visit_id: z.string().uuid().nullish(),
    allergy: z
      .strictObject({
        status: z.enum(ALLERGY_STATES, { message: "Choose whether the patient has allergies" }),
        note: workupNote.nullish(),
      })
      .nullish(),
    expected_updated_at: z.string().max(40).nullish(),
    correction: z.boolean().optional(),
    history: z
      .strictObject({
        ...Object.fromEntries(HISTORY_TEXT_FIELDS.map((f) => [f.id, workupText.nullish()])),
        ...Object.fromEntries(
          HISTORY_YES_NO_FIELDS.map((f) => [
            f.id,
            z
              .strictObject({ answer: z.enum(YES_NO).nullish(), note: workupNote.nullish() })
              .nullish(),
          ]),
        ),
      })
      .default({}),
    exam: z
      .strictObject(
        Object.fromEntries(
          EXAM_REGIONS.map((region) => [
            region.id,
            z
              .strictObject(
                Object.fromEntries(
                  region.items.map((item) => [item.id, workupExamEntry(item).nullish()]),
                ),
              )
              .nullish(),
          ]),
        ),
      )
      .default({}),
  })
  .refine((body) => body.appointment_id || body.visit_id, {
    message: "Open the patient from today's visit",
    path: ["visit_id"],
  });

export const newPatientWorkupQuerySchema = z.object({
  appointment_id: z.coerce.number().int().positive().max(MAX_RECORD_ID).optional(),
  visit_id: z.string().uuid().optional(),
});

const labStamp = z.string().min(1, "Reload the page and try again");
const labReportId = z.coerce.number().int().positive();
const labDecimals = z.coerce
  .number()
  .int()
  .min(0, "Decimals must be 0–4")
  .max(4, "Decimals must be 0–4");

export const labLinkReportSchema = z.object({
  reportId: labReportId,
  expectedUpdatedAt: labStamp,
});

export const labRenameTestSchema = z.object({
  name: z.string().trim().min(2, "Give the test a name").max(120),
  expectedUpdatedAt: labStamp,
});

export const labUnlinkReportSchema = z.object({ expectedUpdatedAt: labStamp });

export const labCreateReportSchema = z.object({
  name: z.string().trim().min(2, "Give the report a name").max(120).optional(),
  expectedUpdatedAt: labStamp,
});

export const labResultsAsFileSchema = z.object({
  value: z.boolean(),
  expectedUpdatedAt: labStamp,
});

export const labAddFieldSchema = z.object({
  name: z.string().trim().min(1, "Give the field a name").max(120),
  unit: z.string().trim().max(40).nullish(),
  noUnit: z.boolean().optional(),
  type: z.enum(["numeric", "text", "group", "select"]).optional(),
  options: z
    .array(z.string().trim().max(40, "Keep each choice under 40 characters"))
    .max(20)
    .nullish(),
  decimals: labDecimals.nullish(),
  formula: z.string().trim().max(500, "Keep the formula under 500 characters").nullish(),
});

export const labUpdateFieldSchema = z.object({
  expectedUpdatedAt: labStamp,
  reportId: labReportId.optional(),
  name: z.string().trim().min(1, "Give the field a name").max(120).optional(),
  unit: z.string().trim().max(40).nullish(),
  noUnit: z.boolean().optional(),
  type: z.enum(["numeric", "text", "group", "select"]).optional(),
  options: z
    .array(z.string().trim().max(40, "Keep each choice under 40 characters"))
    .max(20)
    .nullish(),
  decimals: labDecimals.nullish(),
  active: z.boolean().optional(),
  printOnReport: z.boolean().optional(),
  required: z.boolean().optional(),
  formula: z.string().trim().max(500, "Keep the formula under 500 characters").nullish(),
});

export const labFieldPrintSchema = z.strictObject({ printOnReport: z.boolean() });

export const labMoveFieldSchema = z.object({
  fieldId: labReportId,
  direction: z.enum(["up", "down"]),
});

export const labRemoveFieldSchema = z.object({ expectedUpdatedAt: labStamp });

export const labFormulaFromTextSchema = z.object({
  text: z.string().trim().min(1, "Write the formula in words first").max(500),
  fieldId: labReportId.nullable().optional(),
});

export const labReportSearchSchema = z.object({ q: z.string().trim().max(80).optional() });

const labLimit = z.union([z.number(), z.string().trim().max(20), z.null()]).optional();

export const labRangesSchema = z.object({
  expectedUpdatedAt: labStamp,
  ranges: z
    .array(
      z.object({
        id: z.union([z.string().regex(/^\d+$/), z.number().int()]).nullish(),
        gender: z.enum(["Both", "Male", "Female"], { message: "Choose Both, Male or Female" }),
        minAgeDays: z.coerce.number().int().min(0),
        maxAgeDays: z.coerce.number().int().max(36500),
        min: labLimit,
        max: labLimit,
        minCritical: labLimit,
        maxCritical: labLimit,
        text: z.string().trim().max(120).nullish(),
      }),
    )
    .max(20, "Keep it to 20 ranges or fewer"),
});

export const medicalCertificateQuerySchema = z.object({
  visitId: z.string().uuid("Open the certificate from the patient's visit"),
});

export const medicalCertificateIssueSchema = z.strictObject({
  visitId: z.string().uuid("Open the certificate from the patient's visit"),
  body: z
    .string()
    .trim()
    .min(1, "Write the certificate text")
    .max(CERTIFICATE_BODY_MAX, `Keep the text under ${CERTIFICATE_BODY_MAX} characters`),
});

export const giniflowPastPrescriptionsQuerySchema = z.object({
  q: z.string().trim().min(2, "Type at least 2 characters").max(60),
});

export const moHistorySaveSchema = z.strictObject({
  body: z
    .string()
    .trim()
    .min(1, "Write the history before saving")
    .max(MO_HISTORY_MAX, `Keep the history under ${MO_HISTORY_MAX} characters`),
  baseVersionId: z.number().int().min(0),
});

const diagnosisText = z
  .string()
  .max(DIAGNOSIS_TEXT_MAX, `Keep the diagnoses under ${DIAGNOSIS_TEXT_MAX} characters`)
  .transform((text) =>
    text
      .replace(/\r\n?/g, "\n")
      .replace(/^\s*\n/, "")
      .trimEnd(),
  );

export const diagnosisTextSaveSchema = z.strictObject({
  body: diagnosisText,
  baseText: diagnosisText,
  baseVersionId: z.number().int().min(0),
});

// ── Patient app: pre-visit lab booking & app offers ─────────────────────────
const appLabTest = z.strictObject({
  test_name: z.string().trim().min(1).max(200),
  service_item_id: z.number().int().positive().nullish(),
});

const appLabTests = z.array(appLabTest).max(30).default([]);
const appLabPackageIds = z.array(z.number().int().positive()).max(10).default([]);
const NEEDS_TESTS = { message: "Choose at least one test", path: ["tests"] };

export const appLabQuoteSchema = z
  .strictObject({
    patientId: z.number().int().positive().max(MAX_RECORD_ID),
    appointmentId: z.number().int().positive().max(MAX_RECORD_ID).nullish(),
    tests: appLabTests,
    packageIds: appLabPackageIds,
    offerId: z.number().int().positive().nullish(),
  })
  .refine((v) => v.tests.length + v.packageIds.length > 0, NEEDS_TESTS);

const addressPart = z.string().trim().max(200).nullish();

export const appLabOrderSchema = z
  .strictObject({
    patientId: z.number().int().positive().max(MAX_RECORD_ID),
    appointment_id: z.number().int().positive().max(MAX_RECORD_ID).nullish(),
    tests: appLabTests,
    package_ids: appLabPackageIds,
    collection_type: z.enum(["home", "hospital"]),
    offer_id: z.number().int().positive().nullish(),
    address_house: addressPart,
    address_street: addressPart,
    address_landmark: addressPart,
    address_pincode: z
      .string()
      .trim()
      .regex(/^[0-9]{6}$/, "Enter a 6-digit pincode")
      .nullish(),
    preferred_collection_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullish(),
    on_duplicate: z.enum(["update", "new"]).nullish(),
  })
  .refine((v) => v.tests.length + v.package_ids.length > 0, NEEDS_TESTS)
  .refine(
    (v) =>
      v.collection_type !== "home" ||
      (v.address_house && v.address_street && v.address_landmark && v.address_pincode),
    { message: "Home collection needs a full address", path: ["address_house"] },
  );

export const appVisitConfirmSchema = z.strictObject({
  patientId: z.number().int().positive().max(MAX_RECORD_ID),
});

export const appDateRequestSchema = z.strictObject({
  patientId: z.number().int().positive().max(MAX_RECORD_ID),
  kind: z.enum(["visit", "lab"]),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date"),
});

export const appServiceRequestSchema = z.strictObject({
  patientId: z.number().int().positive().max(MAX_RECORD_ID),
  serviceId: z.string().min(1).max(40),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date"),
  optionId: z.number().int().positive().nullish(),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date")
    .nullish(),
});

export const appSelfBookingSchema = z.strictObject({
  doctor_id: z.number().int().positive().max(MAX_RECORD_ID),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date"),
  time_slot: z.string().trim().min(1).max(20),
});

export const appServiceDateSchema = z.strictObject({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date"),
});

export const notificationsReadSchema = z.union([
  z.object({ ids: z.array(z.coerce.number().int().positive()).min(1).max(100) }),
  z.strictObject({ all: z.literal(true) }),
]);
export const notificationPrefSchema = z.strictObject({
  category: z.enum(NOTIFICATION_CATEGORY_VALUES),
  push_enabled: z.boolean(),
});

export const notificationCategorySchema = z.strictObject({ enabled: z.boolean() });

const audienceDates = { from: z.iso.date().nullish(), to: z.iso.date().nullish() };
const datesInOrder = (v) => !v.from || !v.to || v.from <= v.to;
const DATES_IN_ORDER = { message: "The first date must be before the last date" };
const pickedText = z.string().trim().min(1).max(120).nullish();
const wholeYears = z.number().int().min(0).max(120).nullish();

const audienceFiltersSchema = z.strictObject({
  patient_ids: z.array(z.number().int().positive().max(MAX_RECORD_ID)).min(1).max(200).optional(),
  appointment: z
    .strictObject({
      when: z.enum(["today", "tomorrow", "range"]),
      ...audienceDates,
      state: z.enum(["active", "booked", "arrived", "seen", "cancelled", "no_show"]).optional(),
      doctor_id: z.number().int().positive().max(MAX_RECORD_ID).nullish(),
      visit_type: pickedText,
    })
    .refine(datesInOrder, DATES_IN_ORDER)
    .refine((v) => v.when !== "range" || v.from || v.to, {
      message: "Choose the appointment dates",
    })
    .optional(),
  booking: z
    .strictObject({
      service_id: pickedText,
      status: z.enum(["pending", "accepted", "declined", "cancelled"]).nullish(),
      ...audienceDates,
    })
    .refine(datesInOrder, DATES_IN_ORDER)
    .optional(),
  lab: z
    .strictObject({ state: z.enum(["report_ready", "request_pending"]), ...audienceDates })
    .refine(datesInOrder, DATES_IN_ORDER)
    .optional(),
  patient: z
    .strictObject({
      scheme_codes: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
      diagnosis_ids: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
      age_from: wholeYears,
      age_to: wholeYears,
      sex: z.enum(["Male", "Female", "Other"]).nullish(),
      city: pickedText,
      not_seen_days: z.number().int().min(1).max(3650).nullish(),
      no_upcoming: z.boolean().optional(),
    })
    .refine((v) => v.age_from == null || v.age_to == null || v.age_from <= v.age_to, {
      message: "The lower age must come first",
    })
    .optional(),
  platform: z.enum(["android", "ios"]).nullish(),
});

const campaignCategory = z.enum(CAMPAIGN_CATEGORIES.map((c) => c.value));

export const notificationPreviewSchema = z.strictObject({
  category: campaignCategory,
  filters: audienceFiltersSchema,
});

export const notificationCampaignSchema = z.strictObject({
  request_key: z.uuid(),
  category: campaignCategory,
  title: z.string().trim().min(1, "Write a title").max(80),
  message: z.string().trim().min(1, "Write the message").max(500),
  open_page: z.enum(APP_PAGE_VALUES).nullish(),
  filters: audienceFiltersSchema,
  scheduled_at: z.iso.datetime({ offset: true }).nullish(),
});

export const serviceOfferSchema = z.strictObject({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date"),
  doctor_name: z.string().max(120).optional(),
  time_slot: z.string().max(40).optional(),
  visit_type: z.enum(["New Patient", "Follow-Up", "Investigation", "OPD"]),
  note: z.string().max(300).optional(),
  allow_duplicate: z.boolean().optional(),
});

export const serviceAcceptSchema = z.strictObject({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date")
    .optional(),
  doctor_name: z.string().max(120).optional(),
  time_slot: z.string().max(40).optional(),
  visit_type: z.enum(["New Patient", "Follow-Up", "Investigation", "OPD"]).optional(),
  note: z.string().max(300).optional(),
  allow_duplicate: z.boolean().optional(),
});

export const labAppApproveSchema = z.strictObject({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date")
    .optional(),
  note: z.string().max(300).optional(),
  allow_duplicate: z.boolean().optional(),
});

export const serviceDecisionSchema = z.strictObject({
  note: z.string().trim().min(1, "Tell the patient why").max(300),
});

export const appLabNudgeSchema = z.strictObject({
  patientId: z.number().int().positive().max(MAX_RECORD_ID),
  appointmentId: z.number().int().positive().max(MAX_RECORD_ID),
});

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date")
  .nullish();
const dayCount = z.number().int().min(0).max(365).nullish();

const appOfferFields = {
  title: z.string().trim().min(1, "Give the offer a title").max(120),
  description: z.string().trim().max(500).nullish(),
  banner_text: z.string().trim().max(160).nullish(),
  kind: z.enum(["percent", "flat"]),
  value: z.number().positive("Value must be more than 0").max(100000),
  rule: z.enum(["days_before_appointment", "date_range", "always"]),
  min_days_before: dayCount,
  max_days_before: dayCount,
  scheme_codes: z.array(z.string().trim().min(1).max(60)).max(50).nullish(),
  valid_from: isoDate,
  valid_to: isoDate,
  priority: z.number().int().min(0).max(1000),
  is_active: z.boolean(),
};

export const appOfferCreateSchema = z.strictObject({
  ...appOfferFields,
  priority: appOfferFields.priority.default(0),
  is_active: appOfferFields.is_active.default(false),
});
export const appOfferUpdateSchema = z.strictObject(appOfferFields).partial();

const appLabPackageFields = {
  name: z.string().trim().min(1, "Give the package a name").max(120),
  description: z.string().trim().max(300).nullish(),
  price: z.number().positive("Price must be more than 0").max(1000000),
  allow_offers: z.boolean(),
  sort_order: z.number().int().min(0).max(10000),
  is_active: z.boolean(),
  test_ids: z
    .array(z.number().int().positive())
    .min(2, "Choose at least 2 tests for the package")
    .max(60),
};

export const appLabPackageCreateSchema = z.strictObject({
  ...appLabPackageFields,
  allow_offers: appLabPackageFields.allow_offers.default(false),
  sort_order: appLabPackageFields.sort_order.optional(),
  is_active: appLabPackageFields.is_active.default(false),
});
export const appLabPackageUpdateSchema = z.strictObject(appLabPackageFields).partial();

// Kept in step with OPTION_SERVICES in services/patientApp/serviceOptions.js.
const APP_OPTION_SERVICES = ["xray", "mri", "ct", "machine", "physio", "homecare", "doctor"];

const appServiceOptionFields = {
  parent_id: z.number().int().positive().nullish(),
  name: z.string().trim().min(1, "Give the option a name").max(120),
  description: z.string().trim().max(300).nullish(),
  plan: z.enum(["group", "single", "package"]),
  sessions: z.number().int().min(1).max(365).nullish(),
  price: z.number().min(0).max(1000000).nullish(),
  service_item_id: z.number().int().positive().nullish(),
  sort_order: z.number().int().min(0).max(10000),
  is_active: z.boolean(),
};

export const appServiceOptionCreateSchema = z.strictObject({
  ...appServiceOptionFields,
  service_id: z.enum(APP_OPTION_SERVICES),
  plan: appServiceOptionFields.plan.default("single"),
  sort_order: appServiceOptionFields.sort_order.optional(),
  is_active: appServiceOptionFields.is_active.default(false),
});
export const appServiceOptionOrderSchema = z.strictObject({
  service_id: z.enum(APP_OPTION_SERVICES),
  parent_id: z.number().int().positive().nullish(),
  ids: z.array(z.number().int().positive()).min(1).max(500),
});
export const appServiceOptionUpdateSchema = z.strictObject(appServiceOptionFields).partial();

const labLabelStamp = z.string().min(1, "Reload the page and try again");
const labSampleTypeFields = {
  name: z.string().trim().min(2, "Give the sample type a name").max(60),
  suffix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(SAMPLE_SUFFIX_PATTERN, "Use 1 to 6 capital letters or digits"),
  tubeColour: z.string().trim().max(30).nullish(),
  tubeHex: z
    .string()
    .trim()
    .toUpperCase()
    .regex(TUBE_HEX_PATTERN, "Use a colour code like #7B3FA0")
    .nullish(),
  defaultStickers: z.coerce
    .number()
    .int()
    .min(LABEL_LIMITS.STICKERS.min)
    .max(LABEL_LIMITS.STICKERS.max),
  sort: z.coerce.number().int().min(0).max(9999).optional(),
};

export const labSampleTypeCreateSchema = z.strictObject(labSampleTypeFields);

export const labSampleTypeUpdateSchema = z.strictObject({
  ...labSampleTypeFields,
  expectedUpdatedAt: labLabelStamp,
});

export const labSampleTypeActiveSchema = z.strictObject({
  active: z.boolean(),
  expectedUpdatedAt: labLabelStamp,
});

export const labReportSampleTypesSchema = z.strictObject({
  sampleTypeIds: z.array(z.coerce.number().int().positive()).max(10),
});

const labLabelSettingsFields = {
  widthMm: z.coerce.number().min(LABEL_LIMITS.WIDTH_MM.min).max(LABEL_LIMITS.WIDTH_MM.max),
  heightMm: z.coerce.number().min(LABEL_LIMITS.HEIGHT_MM.min).max(LABEL_LIMITS.HEIGHT_MM.max),
  fontSize: z.coerce.number().min(LABEL_LIMITS.FONT_SIZE.min).max(LABEL_LIMITS.FONT_SIZE.max),
  fields: z
    .array(z.enum(LABEL_FIELD_KEYS, { message: "Choose fields from the list" }))
    .min(1, "Choose at least one field to print"),
  floorCasePrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(FLOOR_CASE_PREFIX_PATTERN, "Use 1 to 3 capital letters")
    .refine((value) => value !== HEALTHRAY_CASE_PREFIX, "G is used by HealthRay cases"),
  maxBarcodeLength: z.coerce
    .number()
    .int()
    .min(LABEL_LIMITS.BARCODE_LENGTH.min)
    .max(LABEL_LIMITS.BARCODE_LENGTH.max),
};

export const labLabelSettingsPreviewSchema = z.strictObject(labLabelSettingsFields);

export const labLabelSettingsSchema = z.strictObject({
  ...labLabelSettingsFields,
  expectedUpdatedAt: labLabelStamp,
});

export const labLabelAssignSchema = z.strictObject({
  testName: z.string().trim().min(1).max(200),
  sampleTypeId: z.coerce.number().int().positive(),
  remember: z.boolean().optional(),
});

export const labTestMachineAssignSchema = z.strictObject({
  testName: z.string().trim().min(1).max(200),
  modelIds: z.array(z.number().int().positive()).max(10),
  remember: z.boolean().optional(),
});

export const labLabelPrintSchema = z.strictObject({
  samples: z
    .array(
      z.strictObject({
        id: z.string().uuid("Reload the page and try again"),
        copies: z.coerce
          .number()
          .int()
          .min(LABEL_LIMITS.STICKERS.min, "Print at least 1 sticker")
          .max(LABEL_LIMITS.STICKERS.max, `Print at most ${LABEL_LIMITS.STICKERS.max} stickers`),
      }),
    )
    .min(1, "Choose at least one sample to print")
    .max(20),
  reprintReason: z.string().trim().max(REPRINT_REASON_MAX).optional(),
});

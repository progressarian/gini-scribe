import { Router } from "express";
import { requireCapability } from "../middleware/auth.js";
import { validateQuery } from "../middleware/validate.js";
import { CAPABILITIES as CAP } from "../../shared/permissions.js";
import { BILLING_AUDIT_LABELS, billingPatientSheetQuerySchema } from "../schemas/index.js";
import { billingRoute as run, sendFailure, sendXlsx } from "./billingHttp.js";
import { logAuditAccess } from "../services/billing/auditReport.js";
import { exportPatientSheet, listPatientSheet } from "../services/billing/patientSheet.js";

const router = Router();
const BASE = "/billing/patient-sheet";
const reports = requireCapability(CAP.BILLING_REPORTS);
const query = validateQuery(billingPatientSheetQuerySchema, BILLING_AUDIT_LABELS);
const who = (req) => req.doctor?.doctor_id;

router.get(
  BASE,
  reports,
  query,
  run("OPD master sheet", 200, async (req) => {
    const sheet = await listPatientSheet(req.query);
    logAuditAccess(who(req), "billing_patient_sheet_view", {
      page: sheet.page,
      rows: sheet.total.count,
      filters: sheet.filters,
    });
    return sheet;
  }),
);

router.get(`${BASE}/export`, reports, query, async (req, res) => {
  try {
    const file = await exportPatientSheet(req.query);
    logAuditAccess(who(req), "billing_patient_sheet_export", {
      rows: file.count,
      filters: file.filters,
    });
    sendXlsx(res, file.buffer, file.fileName);
  } catch (e) {
    sendFailure("OPD master sheet export", res, e);
  }
});

export default router;

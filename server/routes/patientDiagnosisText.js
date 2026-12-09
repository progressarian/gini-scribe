import express from "express";
import { requireCapability } from "../middleware/auth.js";
import { blockWriteGuard } from "../middleware/blockWriteGuard.js";
import { validate } from "../middleware/validate.js";
import { handleError } from "../utils/errorHandler.js";
import { CAPABILITIES as CAP } from "../../shared/permissions.js";
import { diagnosisTextSaveSchema } from "../schemas/index.js";
import { getDiagnosisText, saveDiagnosisText } from "../services/patients/diagnosisText.js";
import { invalidatePatientSummaries } from "../services/summaryCache.js";

const router = express.Router();

router.param("patientId", blockWriteGuard);

const route = (label, work) => async (req, res) => {
  try {
    const patientId = Number(req.params.patientId);
    if (!Number.isInteger(patientId) || patientId <= 0 || patientId > 2147483647)
      return res.status(400).json({ error: "Invalid patient ID" });
    res.set("Cache-Control", "no-store");
    res.json(await work(req, patientId));
  } catch (e) {
    handleError(res, e, label);
  }
};

router.get(
  "/patients/:patientId/diagnosis-text",
  requireCapability(CAP.PATIENT_CHART),
  route("Load diagnosis text", (_req, patientId) => getDiagnosisText(patientId)),
);

router.put(
  "/patients/:patientId/diagnosis-text",
  requireCapability(CAP.CLINICAL_WRITE),
  validate(diagnosisTextSaveSchema, { body: "Diagnoses" }),
  route("Save diagnosis text", async (req, patientId) => {
    const saved = await saveDiagnosisText(patientId, req.body, req.doctor?.doctor_id ?? null);
    invalidatePatientSummaries(patientId).catch((e) =>
      console.warn("[Diagnosis text] Summary refresh skipped:", e.message),
    );
    return saved;
  }),
);

export default router;

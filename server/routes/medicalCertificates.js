import express from "express";
import { requireCapability } from "../middleware/auth.js";
import { blockWriteGuard } from "../middleware/blockWriteGuard.js";
import { validate, validateQuery } from "../middleware/validate.js";
import { handleError } from "../utils/errorHandler.js";
import { CAPABILITIES as CAP } from "../../shared/permissions.js";
import { medicalCertificateIssueSchema, medicalCertificateQuerySchema } from "../schemas/index.js";
import {
  certificateContext,
  certificatePdf,
  issueCertificate,
} from "../services/medicalCertificate/certificates.js";

const router = express.Router();

router.param("patientId", blockWriteGuard);

const positiveId = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 && id <= 2147483647 ? id : null;
};

const route = (label, work) => async (req, res) => {
  try {
    const patientId = positiveId(req.params.patientId);
    if (!patientId) return res.status(400).json({ error: "Invalid patient ID" });
    await work(req, res, patientId);
  } catch (e) {
    handleError(res, e, label);
  }
};

const actorOf = (req) => req.doctor?.doctor_id ?? null;

router.get(
  "/visit/:patientId/medical-certificates",
  requireCapability(CAP.PATIENT_CHART),
  validateQuery(medicalCertificateQuerySchema),
  route("Load medical certificates", async (req, res, patientId) => {
    res.json(await certificateContext(patientId, req.query.visitId, actorOf(req)));
  }),
);

router.post(
  "/visit/:patientId/medical-certificates",
  requireCapability(CAP.MEDICAL_CERTIFICATE_ISSUE),
  validate(medicalCertificateIssueSchema),
  route("Issue medical certificate", async (req, res, patientId) => {
    res.status(201).json(await issueCertificate(patientId, req.body, actorOf(req)));
  }),
);

router.get(
  "/visit/:patientId/medical-certificates/:certificateId/pdf",
  requireCapability(CAP.PATIENT_CHART),
  route("Medical certificate PDF", async (req, res, patientId) => {
    const certificateId = positiveId(req.params.certificateId);
    if (!certificateId) return res.status(400).json({ error: "Invalid certificate ID" });
    const { pdf, fileName } = await certificatePdf(patientId, certificateId, actorOf(req));
    res.set("Content-Type", "application/pdf");
    res.set("Content-Disposition", `inline; filename="${fileName}"`);
    res.set("Cache-Control", "no-store");
    res.send(Buffer.from(pdf));
  }),
);

export default router;

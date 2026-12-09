import express from "express";
import { requireCapability } from "../middleware/auth.js";
import { handleError } from "../utils/errorHandler.js";
import { CAPABILITIES as CAP } from "../../shared/permissions.js";
import { listVisitNotes, visitNotePrescription } from "../services/visit/visitNotes.js";
import { generatePrescriptionPdf } from "../services/prescriptionHtmlPdf.js";
import { withAppointmentRxContext } from "../services/prescriptionAutoSave.js";

const router = express.Router();

const positiveId = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

router.get("/visit-notes/:patientId", requireCapability(CAP.PATIENT_CHART), async (req, res) => {
  const patientId = positiveId(req.params.patientId);
  if (!patientId) return res.status(400).json({ error: "Invalid patient ID" });
  try {
    res.json({ notes: await listVisitNotes(patientId) });
  } catch (e) {
    handleError(res, e, "Load visit notes");
  }
});

router.get(
  "/visit-notes/:patientId/:appointmentId/prescription.pdf",
  requireCapability(CAP.PATIENT_CHART),
  async (req, res) => {
    const patientId = positiveId(req.params.patientId);
    const appointmentId = positiveId(req.params.appointmentId);
    if (!patientId || !appointmentId)
      return res.status(400).json({ error: "Invalid patient or visit ID" });
    try {
      const payload = await visitNotePrescription(patientId, appointmentId);
      const pdf = await generatePrescriptionPdf(
        await withAppointmentRxContext(patientId, appointmentId, payload),
      );
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `inline; filename="Rx-${patientId}-${payload.rxDate || appointmentId}.pdf"`,
      );
      res.setHeader("Content-Length", pdf.length);
      res.end(pdf);
    } catch (e) {
      handleError(res, e, "Print visit prescription");
    }
  },
);

export default router;

import { Router } from "express";
import { requireDoctor } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { consentAnswersSchema } from "../schemas/privacy.js";
import { patientConsents, saveConsents } from "../services/compliance/consents.js";
import { handleError } from "../utils/errorHandler.js";

const router = Router();

const withPatient = (label, work) => async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid patient" });
    res.json(await work(id, req));
  } catch (e) {
    if (e.fields) return res.status(e.status).json({ error: e.message, fields: e.fields });
    handleError(res, e, label);
  }
};

router.get(
  "/patients/:id/consents",
  requireDoctor,
  withPatient("Patient consents", (id) => patientConsents(id)),
);

router.post(
  "/patients/:id/consents",
  requireDoctor,
  validate(consentAnswersSchema),
  withPatient("Save patient consents", (id, req) =>
    saveConsents(id, req.body, req.doctor.doctor_id),
  ),
);

export default router;

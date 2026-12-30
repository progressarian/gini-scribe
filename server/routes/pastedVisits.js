import { Router } from "express";
import { requireCapability } from "../middleware/auth.js";
import { validate, validateQuery } from "../middleware/validate.js";
import {
  pastedVisitContextSchema,
  pastedVisitReadSchema,
  pastedVisitSaveSchema,
} from "../schemas/pastedVisit.js";
import { visitContext } from "../services/pastedVisit/context.js";
import { readPastedVisit } from "../services/pastedVisit/read.js";
import { savePastedVisit } from "../services/pastedVisit/save.js";
import { handleError } from "../utils/errorHandler.js";
import { CAPABILITIES } from "../../shared/permissions.js";

const router = Router();
const gate = requireCapability(CAPABILITIES.ADMIN);
const LABELS = { text: "Prescription", labs: "Test results", tests: "Tests to order" };

const route = (label, work) => async (req, res) => {
  try {
    res.json(await work(req));
  } catch (e) {
    handleError(res, e, label);
  }
};

router.post(
  "/pasted-visits/read",
  gate,
  validate(pastedVisitReadSchema, LABELS),
  route("Read prescription", (req) => readPastedVisit(req.body.text)),
);

router.get(
  "/pasted-visits/context",
  gate,
  validateQuery(pastedVisitContextSchema),
  route("Visit check", (req) =>
    visitContext(req.query.patient_id, req.query.visit_date, req.query.doctor_id),
  ),
);

router.post(
  "/pasted-visits",
  gate,
  validate(pastedVisitSaveSchema, LABELS),
  route("Save visit", (req) => savePastedVisit(req.body, req.doctor?.doctor_id ?? null)),
);

export default router;

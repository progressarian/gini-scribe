import express from "express";
import { requireCapability } from "../middleware/auth.js";
import { blockWriteGuard } from "../middleware/blockWriteGuard.js";
import { validate } from "../middleware/validate.js";
import { handleError } from "../utils/errorHandler.js";
import { CAPABILITIES as CAP } from "../../shared/permissions.js";
import { moHistorySaveSchema } from "../schemas/index.js";
import { listMoHistory, saveMoHistory } from "../services/patients/moHistory.js";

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
  "/patients/:patientId/mo-history",
  requireCapability(CAP.PATIENT_CHART),
  route("Load patient history", (_req, patientId) => listMoHistory(patientId)),
);

router.post(
  "/patients/:patientId/mo-history",
  requireCapability(CAP.GINIFLOW_STATION_MO),
  validate(moHistorySaveSchema, { body: "History", baseVersionId: "History version" }),
  route("Save patient history", (req, patientId) =>
    saveMoHistory(patientId, req.body, req.doctor?.doctor_id ?? null),
  ),
);

export default router;

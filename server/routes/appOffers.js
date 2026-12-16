// Admin CRUD for patient-app offers (/settings/app-offers). Gated by
// APP_OFFERS_MANAGE through ROUTE_CAPABILITIES and doctor-only via
// DOCTOR_ONLY_PREFIXES (middleware/auth.js).
import { Router } from "express";
import { handleError } from "../utils/errorHandler.js";
import { validate } from "../middleware/validate.js";
import { appOfferCreateSchema, appOfferUpdateSchema } from "../schemas/index.js";
import {
  createOffer,
  deleteOffer,
  listOffers,
  updateOffer,
} from "../services/patientApp/appOffers.js";

const router = Router();

const offerId = (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid offer id" });
    return null;
  }
  return id;
};

const sendError = (res, e, label) =>
  e?.status && e.status < 500
    ? res.status(e.status).json({ error: e.message })
    : handleError(res, e, label);

router.get("/app-offers", async (req, res) => {
  try {
    res.json(await listOffers());
  } catch (e) {
    sendError(res, e, "List app offers");
  }
});

router.post("/app-offers", validate(appOfferCreateSchema), async (req, res) => {
  try {
    res.status(201).json(await createOffer(req.body, req.doctor?.doctor_id));
  } catch (e) {
    sendError(res, e, "Create app offer");
  }
});

router.patch("/app-offers/:id", validate(appOfferUpdateSchema), async (req, res) => {
  try {
    const id = offerId(req, res);
    if (!id) return;
    res.json(await updateOffer(id, req.body));
  } catch (e) {
    sendError(res, e, "Update app offer");
  }
});

router.delete("/app-offers/:id", async (req, res) => {
  try {
    const id = offerId(req, res);
    if (!id) return;
    await deleteOffer(id);
    res.json({ success: true });
  } catch (e) {
    sendError(res, e, "Delete app offer");
  }
});

export default router;

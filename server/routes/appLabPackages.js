// Admin CRUD for lab test packages in the patient app (/settings/app). Gated by
// APP_OFFERS_MANAGE through ROUTE_CAPABILITIES and doctor-only via
// DOCTOR_ONLY_PREFIXES (middleware/auth.js).
import { Router } from "express";
import { handleError } from "../utils/errorHandler.js";
import { validate } from "../middleware/validate.js";
import { appLabPackageCreateSchema, appLabPackageUpdateSchema } from "../schemas/index.js";
import {
  createPackage,
  deletePackage,
  listPackages,
  updatePackage,
} from "../services/patientApp/labPackages.js";

const router = Router();

const packageId = (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid package id" });
    return null;
  }
  return id;
};

const sendError = (res, e, label) =>
  e?.status && e.status < 500
    ? res.status(e.status).json({ error: e.message })
    : handleError(res, e, label);

router.get("/app-lab-packages", async (req, res) => {
  try {
    res.json(await listPackages());
  } catch (e) {
    sendError(res, e, "List app lab packages");
  }
});

router.post("/app-lab-packages", validate(appLabPackageCreateSchema), async (req, res) => {
  try {
    res.status(201).json(await createPackage(req.body, req.doctor?.doctor_id));
  } catch (e) {
    sendError(res, e, "Create app lab package");
  }
});

router.patch("/app-lab-packages/:id", validate(appLabPackageUpdateSchema), async (req, res) => {
  try {
    const id = packageId(req, res);
    if (!id) return;
    res.json(await updatePackage(id, req.body));
  } catch (e) {
    sendError(res, e, "Update app lab package");
  }
});

router.delete("/app-lab-packages/:id", async (req, res) => {
  try {
    const id = packageId(req, res);
    if (!id) return;
    await deletePackage(id);
    res.json({ success: true });
  } catch (e) {
    sendError(res, e, "Delete app lab package");
  }
});

export default router;

// Admin CRUD for what patients pick inside an app booking service: X-ray and
// machine tests (linked to the billing master), MRI/CT types, physio sessions
// and packages, home care. Managed at /settings/app. Gated by
// APP_OFFERS_MANAGE through ROUTE_CAPABILITIES and doctor-only via
// DOCTOR_ONLY_PREFIXES (middleware/auth.js).
import { Router } from "express";
import { handleError } from "../utils/errorHandler.js";
import { validate } from "../middleware/validate.js";
import {
  appServiceOptionCreateSchema,
  appServiceOptionOrderSchema,
  appServiceOptionUpdateSchema,
} from "../schemas/index.js";
import {
  createOption,
  deleteOption,
  listOptions,
  reorderOptions,
  updateOption,
} from "../services/patientApp/serviceOptions.js";

const router = Router();

const optionId = (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid option id" });
    return null;
  }
  return id;
};

const sendError = (res, e, label) =>
  e?.status && e.status < 500
    ? res.status(e.status).json({ error: e.message })
    : handleError(res, e, label);

router.get("/app-service-options", async (req, res) => {
  try {
    res.json(await listOptions(req.query.service || null));
  } catch (e) {
    sendError(res, e, "List app service options");
  }
});

router.post("/app-service-options", validate(appServiceOptionCreateSchema), async (req, res) => {
  try {
    res.status(201).json(await createOption(req.body, req.doctor?.doctor_id));
  } catch (e) {
    sendError(res, e, "Create app service option");
  }
});

router.put(
  "/app-service-options/order",
  validate(appServiceOptionOrderSchema),
  async (req, res) => {
    try {
      await reorderOptions(req.body);
      res.json(await listOptions());
    } catch (e) {
      sendError(res, e, "Reorder app service options");
    }
  },
);

router.patch(
  "/app-service-options/:id",
  validate(appServiceOptionUpdateSchema),
  async (req, res) => {
    try {
      const id = optionId(req, res);
      if (!id) return;
      res.json(await updateOption(id, req.body));
    } catch (e) {
      sendError(res, e, "Update app service option");
    }
  },
);

router.delete("/app-service-options/:id", async (req, res) => {
  try {
    const id = optionId(req, res);
    if (!id) return;
    await deleteOption(id);
    res.json({ success: true });
  } catch (e) {
    sendError(res, e, "Delete app service option");
  }
});

export default router;

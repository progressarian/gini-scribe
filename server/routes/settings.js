import express from "express";
import { validate } from "../middleware/validate.js";
import { requireCapability } from "../middleware/auth.js";
import { CAPABILITIES } from "../../shared/permissions.js";
import { prescriptionFooterSchema, rxOrderRulesSchema } from "../schemas/index.js";
import { getPrescriptionFooter, setPrescriptionFooter } from "../services/prescriptionFooter.js";
import { buildPrescriptionPreviewHtml } from "../services/prescriptionPreview.js";
import {
  getPrescriptionLogo,
  setPrescriptionLogo,
  resetPrescriptionLogo,
} from "../services/prescriptionLogo.js";
import {
  DEFAULT_RX_ORDER,
  getRxOrderRules,
  resetRxOrderRules,
  setRxOrderRules,
} from "../services/medication/rxOrderRules.js";
import { handleError } from "../utils/errorHandler.js";

const router = express.Router();

// Mounted flat under /api, so these sit at /api/admin/prescription-footer —
// covered by the ["/api/admin", CAP.ADMIN] prefix rule in middleware/auth.js
// rather than a new capability, because editing what every prescription prints
// is exactly the reach ADMIN already describes.
router.get("/admin/prescription-footer", async (_req, res) => {
  try {
    res.json(await getPrescriptionFooter({ fresh: true }));
  } catch (e) {
    handleError(res, e, "Read prescription footer");
  }
});

router.put("/admin/prescription-footer", validate(prescriptionFooterSchema), async (req, res) => {
  try {
    res.json(await setPrescriptionFooter(req.body));
  } catch (e) {
    handleError(res, e, "Update prescription footer");
  }
});

router.post("/admin/prescription-preview", validate(prescriptionFooterSchema), async (req, res) => {
  try {
    res.json({ html: await buildPrescriptionPreviewHtml(req.body) });
  } catch (e) {
    handleError(res, e, "Preview prescription");
  }
});

// The letterhead mark. Read separately from the footer text because the payload
// is a data URI measured in tens of kilobytes — the footer form should not carry
// it on every refetch.
router.get("/admin/prescription-logo", async (_req, res) => {
  try {
    res.json(await getPrescriptionLogo({ fresh: true }));
  } catch (e) {
    handleError(res, e, "Read prescription logo");
  }
});

router.put("/admin/prescription-logo", async (req, res) => {
  try {
    res.json(await setPrescriptionLogo(req.body?.dataUri));
  } catch (e) {
    handleError(res, e, "Update prescription logo");
  }
});

router.delete("/admin/prescription-logo", async (_req, res) => {
  try {
    res.json(await resetPrescriptionLogo());
  } catch (e) {
    handleError(res, e, "Reset prescription logo");
  }
});

const rxOrderPayload = (rules) => ({ rules, defaults: DEFAULT_RX_ORDER });

const rxOrderGate = requireCapability(CAPABILITIES.RX_ORDER_SETTINGS);

router.get("/settings/rx-order", rxOrderGate, async (_req, res) => {
  try {
    res.json(rxOrderPayload(await getRxOrderRules({ fresh: true })));
  } catch (e) {
    handleError(res, e, "Read medicine order");
  }
});

router.put("/settings/rx-order", rxOrderGate, validate(rxOrderRulesSchema), async (req, res) => {
  try {
    res.json(rxOrderPayload(await setRxOrderRules(req.body, req.doctor?.doctor_id ?? null)));
  } catch (e) {
    handleError(res, e, "Update medicine order");
  }
});

router.delete("/settings/rx-order", rxOrderGate, async (req, res) => {
  try {
    res.json(rxOrderPayload(await resetRxOrderRules(req.doctor?.doctor_id ?? null)));
  } catch (e) {
    handleError(res, e, "Reset medicine order");
  }
});

export default router;

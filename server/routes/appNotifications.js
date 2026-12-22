// Messages to app patients (/settings/app, Notifications). Admin only: gated by
// APP_NOTIFICATIONS_MANAGE through ROUTE_CAPABILITIES and doctor-only via
// DOCTOR_ONLY_PREFIXES (middleware/auth.js).
import { Router } from "express";
import { NOTIFICATION_CATEGORY_VALUES } from "../../shared/patientNotifications.js";
import { validate } from "../middleware/validate.js";
import {
  notificationCampaignSchema,
  notificationCategorySchema,
  notificationPreviewSchema,
} from "../schemas/index.js";
import {
  audienceOptions,
  previewAudience,
  searchAppPatients,
} from "../services/patientApp/campaignAudience.js";
import {
  cancelCampaign,
  createCampaign,
  listAutomatic,
  listCampaigns,
} from "../services/patientApp/campaigns.js";
import { listCategories, setCategory } from "../services/patientApp/notificationRules.js";
import { handleError } from "../utils/errorHandler.js";

const router = Router();

const answer = (label, work) => async (req, res) => {
  try {
    res.json(await work(req));
  } catch (e) {
    if (e?.status && e.status < 500) res.status(e.status).json({ error: e.message });
    else handleError(res, e, label);
  }
};

const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
const wholeNumber = (value, fallback, max) =>
  Math.min(max, Math.max(1, Number.parseInt(value, 10) || fallback));
const pageOf = ({ page, limit }) => ({
  page: wholeNumber(page, 1, 100000),
  limit: wholeNumber(limit, 25, 100),
});
const knownCategory = (value) =>
  NOTIFICATION_CATEGORY_VALUES.includes(value) ? value : fail(404, "Unknown category");

router.get(
  "/app-notifications/categories",
  answer("List notification categories", () => listCategories()),
);

router.put(
  "/app-notifications/categories/:category",
  validate(notificationCategorySchema),
  answer("Change notification category", (req) =>
    setCategory(knownCategory(req.params.category), req.body.enabled, req.doctor?.doctor_id),
  ),
);

router.get(
  "/app-notifications/options",
  answer("Notification filter options", () => audienceOptions()),
);

router.get(
  "/app-notifications/patients",
  answer("Search app patients", (req) => searchAppPatients(String(req.query.q ?? ""))),
);

router.post(
  "/app-notifications/preview",
  validate(notificationPreviewSchema),
  answer("Preview notification", (req) => previewAudience(req.body)),
);

router.get(
  "/app-notifications/campaigns",
  answer("List notifications sent", (req) => listCampaigns(pageOf(req.query))),
);

router.post(
  "/app-notifications/campaigns",
  validate(notificationCampaignSchema),
  answer("Send notification", (req) => createCampaign(req.body, req.doctor?.doctor_id)),
);

router.post(
  "/app-notifications/campaigns/:id/cancel",
  answer("Cancel notification", (req) =>
    /^\d{1,18}$/.test(req.params.id)
      ? cancelCampaign(req.params.id, req.doctor?.short_name || req.doctor?.doctor_name)
      : fail(400, "Invalid message id"),
  ),
);

router.get(
  "/app-notifications/automatic",
  answer("List automatic notifications", (req) =>
    listAutomatic({
      ...pageOf(req.query),
      q: String(req.query.q ?? ""),
      category: req.query.category ? knownCategory(req.query.category) : null,
    }),
  ),
);

export default router;

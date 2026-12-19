import { Router } from "express";
import { requireCapability } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import {
  accessLogListSchema,
  privacyRequestCreateSchema,
  privacyRequestListSchema,
  privacyRequestUpdateSchema,
} from "../schemas/privacy.js";
import { recordAccess } from "../services/compliance/accessLog.js";
import { recordCopyPdf } from "../services/compliance/recordCopy.js";
import { listRecordAccess } from "../services/compliance/accessReport.js";
import {
  createPrivacyRequest,
  getPrivacyRequest,
  listPrivacyRequests,
  updatePrivacyRequest,
} from "../services/compliance/privacyRequests.js";
import { handleError } from "../utils/errorHandler.js";
import { CAPABILITIES as CAP } from "../../shared/permissions.js";

const router = Router();
const gate = requireCapability(CAP.PRIVACY_MANAGE);
const REQUEST = "/privacy/requests/:id(\\d{1,15})";

const answer =
  (label, work, status = 200) =>
  async (req, res) => {
    try {
      res.status(status).json(await work(req));
    } catch (e) {
      handleError(res, e, label);
    }
  };

const listOf = (label, schema, list) => [
  gate,
  (req, res, next) => {
    const parsed = schema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: "Check the filters and try again." });
    req.filters = parsed.data;
    next();
  },
  answer(label, (req) => list(req.filters)),
];

router.get(
  "/privacy/requests",
  ...listOf("Privacy requests", privacyRequestListSchema, (f) => listPrivacyRequests(f)),
);

router.post(
  "/privacy/requests",
  gate,
  validate(privacyRequestCreateSchema),
  answer(
    "Create privacy request",
    (req) => createPrivacyRequest(req.body, req.doctor.doctor_id),
    201,
  ),
);

router.get(
  REQUEST,
  gate,
  answer("Privacy request", (req) => getPrivacyRequest(req.params.id)),
);

router.post(
  `${REQUEST}/status`,
  gate,
  validate(privacyRequestUpdateSchema),
  answer("Update privacy request", (req) =>
    updatePrivacyRequest(req.params.id, req.body, req.doctor.doctor_id),
  ),
);

router.get(`${REQUEST}/record-copy.pdf`, gate, async (req, res) => {
  try {
    const request = await getPrivacyRequest(req.params.id);
    if (request.kind !== "access") {
      return res
        .status(409)
        .json({ error: "Only a request for a copy of records has a download." });
    }
    const pdf = await recordCopyPdf(request.patient_id);
    const { doctor_id, role } = req.doctor;
    recordAccess({
      kind: "patient",
      subject: String(request.patient_id),
      section: "export",
      detail: "copy of records",
      doctor_id,
      role,
      ip: req.ip,
    });
    res.set("Content-Type", "application/pdf");
    res.set("Content-Disposition", `attachment; filename="record-copy-${request.id}.pdf"`);
    res.set("Cache-Control", "no-store");
    res.send(pdf);
  } catch (e) {
    handleError(res, e, "Copy of records");
  }
});

router.get(
  "/privacy/access-log",
  ...listOf("Record access", accessLogListSchema, (f) => listRecordAccess(f)),
);

export default router;

import express from "express";
import { requireCapability } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { CAPABILITIES as CAP, hasCapability } from "../../shared/permissions.js";
import { handleError } from "../utils/errorHandler.js";
import {
  labReviewFixSchema,
  labReviewLinkSchema,
  labReviewMessageSchema,
  labReviewRejectSchema,
  labReviewValueSchema,
  labReviewVerifySchema,
} from "../schemas/labBridge.js";
import { linkBarcode, linkCandidates } from "../services/labBridge/link.js";
import { attentionMessages, resolveMessage, retryMessage } from "../services/labBridge/messages.js";
import { fixMessage, messageToFix } from "../services/labBridge/messageFix.js";
import {
  benchStatus,
  pendingReview,
  qcResults,
  rejectResults,
  resultHistory,
  retryUnmatched,
} from "../services/labBridge/review.js";
import { verifyAndUpdateReports } from "../services/giniflow/labApprove.js";
import { listOrderRequests } from "../services/labBridge/orderRequests.js";
import { listOrderSends, sendAgain } from "../services/labBridge/orderSends.js";
import { editValue } from "../services/labBridge/valueEdit.js";
import { testingResults } from "../services/labBridge/testing.js";

const router = express.Router();
const BASE = "/lab-analyzer-review";
const actor = (req) => req.doctor?.doctor_id ?? null;

router.use(BASE, requireCapability(CAP.LAB_ANALYZER_REVIEW));

const route = (label, work) => async (req, res) => {
  try {
    res.json(await work(req));
  } catch (e) {
    handleError(res, e, label);
  }
};

const optionalId = (value) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

router.get(
  `${BASE}/pending`,
  route("Analyzer results", (req) => pendingReview({ analyzerId: optionalId(req.query.analyzer) })),
);

router.get(
  `${BASE}/status`,
  route("Analyzer status", () => benchStatus()),
);

router.get(
  `${BASE}/results/:id([0-9]+)/history`,
  route("Analyzer result history", (req) => resultHistory(Number(req.params.id))),
);

router.post(
  `${BASE}/results/:id([0-9]+)/value`,
  validate(labReviewValueSchema),
  route("Analyzer value edit", (req) => editValue(Number(req.params.id), req.body, actor(req))),
);

router.post(
  `${BASE}/verify`,
  validate(labReviewVerifySchema),
  route("Analyzer verify", (req) =>
    verifyAndUpdateReports(req.body.ids, actor(req), {
      overrideReason: req.body.overrideReason ?? null,
      mayIssue: hasCapability(req.doctor, CAP.LAB_REPORT_VERIFY),
      printedBy: req.doctor?.doctor_name ?? null,
    }),
  ),
);

router.post(
  `${BASE}/reject`,
  validate(labReviewRejectSchema),
  route("Analyzer reject", (req) => rejectResults(req.body.ids, req.body.reason, actor(req))),
);

router.get(
  `${BASE}/link-candidates`,
  route("Analyzer link search", (req) => linkCandidates(String(req.query.q || ""))),
);

router.post(
  `${BASE}/link`,
  validate(labReviewLinkSchema),
  route("Analyzer link", (req) => linkBarcode(req.body, actor(req))),
);

router.get(
  `${BASE}/messages`,
  route("Analyzer messages", () => attentionMessages()),
);

router.post(
  `${BASE}/messages/:id([0-9]+)/retry`,
  route("Analyzer message retry", (req) => retryMessage(Number(req.params.id), actor(req))),
);

router.post(
  `${BASE}/messages/:id([0-9]+)/resolve`,
  validate(labReviewMessageSchema),
  route("Analyzer message resolve", (req) =>
    resolveMessage(Number(req.params.id), req.body.note, actor(req)),
  ),
);

router.get(
  `${BASE}/messages/:id([0-9]+)`,
  route("Analyzer message", (req) => messageToFix(Number(req.params.id))),
);

router.post(
  `${BASE}/messages/:id([0-9]+)/fix`,
  validate(labReviewFixSchema),
  route("Analyzer message fix", (req) => fixMessage(Number(req.params.id), req.body, actor(req))),
);

router.post(
  `${BASE}/retry-unmatched`,
  route("Analyzer retry", () => retryUnmatched()),
);

const dayAndAnalyzer = (req) => ({
  analyzerId: optionalId(req.query.analyzer),
  date: /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || "") ? req.query.date : istToday(),
});

router.get(
  `${BASE}/qc`,
  route("Analyzer QC", (req) => qcResults(dayAndAnalyzer(req))),
);

router.get(
  `${BASE}/testing`,
  route("Analyzer testing", (req) => testingResults(dayAndAnalyzer(req))),
);

router.get(
  `${BASE}/scans`,
  route("Analyzer scans", (req) => listOrderRequests(dayAndAnalyzer(req))),
);

router.get(
  `${BASE}/sends`,
  route("Analyzer orders sent", (req) => listOrderSends(dayAndAnalyzer(req))),
);

router.post(
  `${BASE}/sends/:id([0-9]+)/again`,
  route("Analyzer order send again", (req) => sendAgain(Number(req.params.id), actor(req))),
);

export default router;

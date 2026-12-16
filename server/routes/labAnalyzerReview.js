import express from "express";
import { requireCapability } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { CAPABILITIES as CAP } from "../../shared/permissions.js";
import { handleError } from "../utils/errorHandler.js";
import { labReviewRejectSchema, labReviewVerifySchema } from "../schemas/labBridge.js";
import {
  benchStatus,
  pendingReview,
  qcResults,
  rejectResults,
  resultHistory,
  retryUnmatched,
  verifyResults,
} from "../services/labBridge/review.js";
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
  `${BASE}/verify`,
  validate(labReviewVerifySchema),
  route("Analyzer verify", (req) => verifyResults(req.body.ids, actor(req))),
);

router.post(
  `${BASE}/reject`,
  validate(labReviewRejectSchema),
  route("Analyzer reject", (req) => rejectResults(req.body.ids, req.body.reason, actor(req))),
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

export default router;

import { Router } from "express";
import { CAPABILITIES } from "../../shared/permissions.js";
import { requireCapability } from "../middleware/auth.js";
import { requestTimings, resetRequestTimings } from "../services/requestTiming.js";

const router = Router();
const admin = requireCapability(CAPABILITIES.ADMIN);

router.get("/system/request-timings", admin, (req, res) => {
  res.json(requestTimings());
});

router.post("/system/request-timings/reset", admin, (req, res) => {
  resetRequestTimings();
  res.json({ ok: true });
});

export default router;

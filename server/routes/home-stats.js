import { Router } from "express";
import { istToday } from "../schemas/opdSummary.js";
import { getHomeStats } from "../services/homeStats.js";
import { doctorScope } from "../services/patientScope.js";
import { handleError } from "../utils/errorHandler.js";

const router = Router();

router.get("/home-stats", async (req, res) => {
  try {
    const date = req.query.date || istToday();
    const scope = doctorScope(req);
    res.json({
      date,
      scope: scope.mine ? "mine" : "all",
      doctor: scope.mine ? scope.shortName || scope.fullName || null : null,
      stats: await getHomeStats(date, { scope, rxMoId: req.rxMoId }),
    });
  } catch (e) {
    handleError(res, e, "Home stats");
  }
});

export default router;

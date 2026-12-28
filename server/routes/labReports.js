import { Router } from "express";
import { requireCapability } from "../middleware/auth.js";
import { validateQuery } from "../middleware/validate.js";
import { CAPABILITIES as CAP } from "../../shared/permissions.js";
import { LAB_REPORT_LABELS, labReportQuerySchema } from "../schemas/index.js";
import { billingRoute as run, sendFailure, sendXlsx } from "./billingHttp.js";
import { labReportCatalog, runLabReport } from "../services/labReports/index.js";
import { labReportWorkbook } from "../services/labReports/workbook.js";

const router = Router();
const BASE = "/lab-reports";
const allowed = requireCapability(CAP.LAB_REPORTS);
const filters = validateQuery(labReportQuerySchema, LAB_REPORT_LABELS);

router.get(
  BASE,
  allowed,
  run("Lab reports catalog", 200, () => labReportCatalog()),
);

router.get(`${BASE}/:key/export.xlsx`, allowed, filters, async (req, res) => {
  try {
    const { buffer, fileName } = await labReportWorkbook(
      req.params.key,
      req.query,
      req.doctor?.doctor_name ?? "",
    );
    sendXlsx(res, buffer, fileName);
  } catch (e) {
    sendFailure("Lab report export", res, e);
  }
});

router.get(
  `${BASE}/:key`,
  allowed,
  filters,
  run("Lab report", 200, (req) => runLabReport(req.params.key, req.query)),
);

export default router;

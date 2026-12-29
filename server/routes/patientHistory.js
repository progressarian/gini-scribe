import { Router } from "express";
import { requireCapability } from "../middleware/auth.js";
import { recordIdGuard } from "../middleware/recordIdGuard.js";
import { validateQuery } from "../middleware/validate.js";
import {
  CAPABILITIES as CAP,
  PATIENT_RECORDS_CAPABILITIES,
  canSeePatientBills,
} from "../../shared/permissions.js";
import { isUuid } from "../../shared/crmReferralRules.js";
import {
  BILLING_DESK_LABELS,
  patientHistoryPageSchema,
  patientHistorySearchSchema,
} from "../schemas/index.js";
import { searchCounterPatients } from "../services/billing/patientLookup.js";
import {
  BILLS_SECTION,
  HISTORY_SECTIONS,
  historyLabReport,
  historyPharmacyBill,
  historySection,
  patientHistory,
} from "../services/patientHistory/index.js";
import { billingRoute as run, sendFailure } from "./billingHttp.js";

const router = Router();
const BASE = "/patient-history";
const gate = [
  requireCapability(CAP.GINIFLOW_STATION_RECEPTION),
  requireCapability(CAP.PATIENT_CHART),
  requireCapability(CAP.BILLING_DESK),
];

const recordsGate = [
  requireCapability(PATIENT_RECORDS_CAPABILITIES),
  requireCapability(CAP.PATIENT_CHART),
];

const patientIdOf = (req) => Number(req.params.patientId);

const numericPatient = (req, res, next) =>
  /^\d+$/.test(req.params.patientId)
    ? next()
    : res.status(400).json({ error: "That patient could not be found" });

const uuidParam = (name) => (req, res, next) =>
  isUuid(req.params[name])
    ? next()
    : res.status(404).json({ error: "That record could not be found" });

const pdf = (context, make) => async (req, res) => {
  try {
    const made = await make(req);
    res.set("Content-Type", "application/pdf");
    res.set("Content-Disposition", `inline; filename="${made.filename}"`);
    res.set("Content-Length", String(made.pdf.length));
    res.set("Cache-Control", "no-store");
    res.send(made.pdf);
  } catch (e) {
    sendFailure(context, res, e);
  }
};

router.param("patientId", recordIdGuard);

router.get(
  `${BASE}/search`,
  gate,
  validateQuery(patientHistorySearchSchema, BILLING_DESK_LABELS),
  run("Patient history search", 200, (req) =>
    searchCounterPatients(req.query.q, undefined, {
      byBillNumber: true,
      byKind: true,
      offset: req.query.offset,
    }),
  ),
);

router.get(
  `${BASE}/:patientId`,
  recordsGate,
  numericPatient,
  run("Patient history", 200, (req) =>
    patientHistory(patientIdOf(req), undefined, { withBills: canSeePatientBills(req.doctor) }),
  ),
);

for (const section of HISTORY_SECTIONS) {
  router.get(
    `${BASE}/:patientId/${section}`,
    section === BILLS_SECTION ? gate : recordsGate,
    numericPatient,
    validateQuery(patientHistoryPageSchema),
    run(`Patient history ${section}`, 200, (req) =>
      historySection(patientIdOf(req), section, req.query),
    ),
  );
}

router.get(
  `${BASE}/:patientId/pharmacy-bills/:billId/bill.pdf`,
  gate,
  numericPatient,
  uuidParam("billId"),
  pdf("Patient history pharmacy bill", (req) =>
    historyPharmacyBill(patientIdOf(req), req.params.billId),
  ),
);

router.get(
  `${BASE}/:patientId/lab-reports/order/:orderId/report.pdf`,
  recordsGate,
  numericPatient,
  uuidParam("orderId"),
  pdf("Patient history lab report", (req) =>
    historyLabReport(patientIdOf(req), { orderId: req.params.orderId }),
  ),
);

router.get(
  `${BASE}/:patientId/lab-reports/case/:caseNo/report.pdf`,
  recordsGate,
  numericPatient,
  pdf("Patient history lab report", (req) =>
    historyLabReport(patientIdOf(req), { caseNo: req.params.caseNo }),
  ),
);

export default router;

import { routePath } from "../utils/routePath.js";
import { messagesRefused } from "../services/compliance/consents.js";
import {
  atSide,
  consultOfRow,
  currentSide,
  stationSide,
} from "../services/giniflow/consultScope.js";
import { consultsOf } from "../services/giniflow/visitConsults.js";
import { refuseOtherDoctor } from "../services/giniflow/consultPrivacy.js";
import { Router } from "express";
import pool from "../config/db.js";
import { istToday } from "../schemas/opdSummary.js";
import { handleError } from "../utils/errorHandler.js";
import { requireCapability } from "../middleware/auth.js";
import {
  attachPrescriptions,
  getRxQueue,
  getRxPatient,
  startRxExplain,
  markRxExplained,
  handOverEchoReport,
  returnRxToQueue,
} from "../services/giniflow/rxStation.js";
import {
  addRxFollowup,
  addRxFollowupMany,
  getRxNotTaken,
  withExplainers,
} from "../services/giniflow/rxFollowups.js";
import { fetchRxFile, previewRxFile, regenerateRx } from "../services/giniflow/printRx.js";
import { decideTestsDue, getBillTestsDue } from "../services/giniflow/testsDue.js";
import { historyTestsForPatient } from "../services/giniflow/testsDueRead.js";
import {
  addOrderedService,
  addOtherProcedure,
  orderedServiceChoices,
  orderedServicesFor,
  removeOrderedService,
} from "../services/billing/orderedServices.js";
import {
  orderedServiceAddSchema,
  orderedServiceOtherSchema,
  orderedServiceChoicesQuerySchema,
  orderedServiceRemoveSchema,
} from "../schemas/billing.js";
import { validate, validateQuery } from "../middleware/validate.js";
import { CAPABILITIES as CAP } from "../../shared/permissions.js";
import {
  giniflowArrivalBillPreviewSchema,
  giniflowArrivalBillSchema,
  giniflowReportReviewSchema,
  homeSampleRecordSchema,
  homeCollectionLimitsSchema,
  homePlanCollectedSchema,
  homePlanDateSchema,
  homePlanPatchSchema,
  homePlanQuerySchema,
  homePlanRefusalSchema,
  homePlanVisitSchema,
  labSiteSchema,
} from "../schemas/index.js";
import {
  assertHomeBooking,
  homePlanHistory,
  listHomePlan,
  markCollected,
  openHomeVisit,
  setCollectionDate,
  setRefusal,
} from "../services/giniflow/homeCollectionPlan.js";
import { actorOf } from "../services/appointmentHistory.js";
import { signalGhm } from "../services/ghmLive.js";
import { patchGhmAppointment } from "./ghm-appointments.js";
import { labSiteOf, setLabSite } from "../services/giniflow/labSite.js";
import { changeToLabOnly } from "../services/giniflow/labOnlyChange.js";
import { homeSampleHistory, saveHomeSample } from "../services/giniflow/homeSampleRecords.js";
import { arrivalBillPreview, commitArrivalBill } from "../services/billing/arrivalBill.js";
import { auditContext } from "../services/billing/audit.js";
import { requestMedicine } from "../services/pharmacy/stockNeeded.js";
import { parsePaste } from "../services/giniflow/rxPaste.js";
import { blockActor, blockedResponse } from "../services/patientBlockGuard.js";
import {
  giniflowRxItemSchema,
  giniflowRxItemPatchSchema,
  giniflowRxDecisionSchema,
  giniflowAllergySchema,
  giniflowRxPauseSchema,
  giniflowRxStopSchema,
  giniflowRxMoveSchema,
  giniflowRxFollowupSchema,
  giniflowRxFollowupManySchema,
  giniflowMedSearchQuerySchema,
  pharmacyMedicineRequestSchema,
  giniflowExternalMedSchema,
  giniflowFinalizeSchema,
  giniflowConsultEditSaveSchema,
  giniflowEditNextVisitSchema,
  giniflowRemoveOrderedTestSchema,
  giniflowRescheduleOrderSchema,
  giniflowOrderNoteSchema,
  giniflowDoctorQueueQuerySchema,
  giniflowPastPrescriptionsQuerySchema,
  giniflowCarePlanSchema,
  GINIFLOW_RX_LABELS,
  giniflowComplaintSchema,
  giniflowHistorySchema,
  giniflowAdviceSchema,
  giniflowRxTextSchema,
  giniflowProposalDecisionSchema,
  giniflowSuggestionDecisionSchema,
  giniflowSuggestionSaveSchema,
  giniflowDateQuerySchema,
  giniflowStationSearchGroupQuerySchema,
  giniflowStationQuerySchema,
  labPatientSearchSchema,
  homeCollectionsQuerySchema,
  machineReportQuerySchema,
  giniflowOutsidePendingQuerySchema,
  giniflowOutsideRemoveSchema,
  giniflowLabAttachmentRemoveSchema,
  giniflowLabAttachmentReplaceSchema,
  giniflowLabAttachmentSchema,
  giniflowLabRouteSchema,
  giniflowLabSplitSchema,
  giniflowLabTargetSchema,
  giniflowMoQueueQuerySchema,
  giniflowPaymentSchemaChecked,
  giniflowCheckinSchema,
  giniflowLabResultsSchema,
  labApproveSchema,
  labPrintCopySchema,
  labPrintSchema,
  labReportIssueSchema,
  labReportPdfRemoveSchema,
  labReportQrStopSchema,
  giniflowJourneyStepSchema,
  giniflowStepStatusSchema,
  giniflowJourneyOrderSchema,
  giniflowConsultChoiceSchema,
  giniflowVisitTypeSchema,
  giniflowLabCaseActionSchema,
  giniflowReportSchema,
  giniflowMachineQuerySchema,
  giniflowMachineAdvanceSchema,
  giniflowMachineAddSchema,
  giniflowOrderTestsSchema,
  giniflowBackForTestsSchema,
  giniflowTestsDueDecisionSchema,
  giniflowCatalogTestSchema,
  giniflowCatalogTestPatchSchema,
  giniflowFloorSettingSchema,
  giniflowFollowUpLimitsSchema,
  giniflowPlanSchema,
  giniflowPlanExtractSchema,
  giniflowProposalSchema,
  giniflowWorkupDraftSchema,
  giniflowSampleSchema,
  giniflowVitalsSchema,
  giniflowDispenseSchema,
  giniflowDispenseAllSchema,
  giniflowArrivalsQuerySchema,
  giniflowReceptionQueueQuerySchema,
  giniflowHealthrayBillQuerySchema,
  giniflowHistoryTestsQuerySchema,
  giniflowCancelSchema,
  giniflowWalkInSchema,
  giniflowSearchQuerySchema,
  giniflowReferralQuerySchema,
  giniflowReferralSchema,
  giniflowReferralResponseSchema,
  giniflowReferralChipSchema,
  giniflowReferralLetterSchema,
  giniflowReferralSendSchema,
  giniflowReferralAppointmentSchema,
  giniflowReferralCompleteSchema,
  giniflowInteractionAckSchema,
  giniflowMoCloseSchema,
  giniflowRxPasteSchema,
  giniflowStartCancelSchema,
  giniflowTestRestoreSchema,
  giniflowTestCancelSchema,
  giniflowCaseCancelSchema,
  giniflowLabTestCancelSchema,
  giniflowLabCaseCancelSchema,
  giniflowStationReleaseSchema,
  giniflowVitalsSkipSchema,
} from "../schemas/index.js";
import {
  getVitalsQueue,
  getVitalsPatient,
  saveVitals,
  saveAllergy,
  startVitals,
  releaseVitals,
  skipVitals,
} from "../services/giniflow/vitalsStation.js";
import { labelOutsourcedPayments } from "../services/giniflow/outsourcedLabels.js";
import { countOutsidePending, listOutsidePending } from "../services/giniflow/outsidePending.js";
import { removeOutsideEntry } from "../services/giniflow/outsideRemoval.js";
import { splitLabOrder } from "../services/giniflow/labSplit.js";
import { markTestsSentOutside, switchLabRoute } from "../services/giniflow/labRoute.js";
import {
  addAttachment,
  listAttachments,
  removeAttachment,
  replaceAttachment,
} from "../services/giniflow/labAttachments.js";
import {
  getPaymentQueue,
  clearPayment,
  clearCharge,
  getTestCatalog,
  getArrivals,
  openExpected,
  markArrived,
  markNoShow,
  markCancelled,
  undoArrival,
  searchWalkInPatients,
  checkInWalkIn,
} from "../services/giniflow/receptionStation.js";
import {
  getLabQueue,
  labQueueTestCounts,
  narrowLabQueue,
  sendPaidTestsToLab,
  advanceSample,
  collectAtHome,
  markLabCaseAction,
  uploadLabCaseReport,
  uploadReport,
  uploadOutsideReport,
  markCaseSentOutside,
  uploadOutsideCaseReport,
  fetchStoredReport,
  cancelDrawing,
} from "../services/giniflow/labStation.js";
import {
  homeCollectionsWorkbook,
  listHomeCollections,
} from "../services/giniflow/homeCollectionReport.js";
import { getMachineReport, machineReportWorkbook } from "../services/giniflow/machineReport.js";
import { sendXlsx } from "./billingHttp.js";
import { releaseVisit } from "../services/giniflow/stationRelease.js";
import { addExtraReport, removeExtraReport } from "../services/giniflow/extraReports.js";
import {
  getReferrals,
  searchReferralPatients,
  createReferral,
  removeReferral,
  renderLetter,
  fetchStoredLetter,
  loadReferralHeader,
  generateLetter,
  sendLetter,
  bookAppointment,
  completeReferral,
  recordResponse,
  referralsForVisit,
} from "../services/giniflow/referralsStation.js";
import { extractPlan } from "../services/giniflow/planExtract.js";
import {
  decideSuggestion,
  listSuggestions,
  saveSuggestion,
  SUGGESTION_FIELDS,
} from "../services/giniflow/planSuggestions.js";
import {
  getMoQueue,
  getMoPatient,
  startWorkup,
  prepareWorkup,
  holdForFirstWriter,
  chiefDraftAccess,
  savePlan,
  saveWorkupDraft,
  addProposal,
  withdrawProposal,
  getTestPanels,
  orderTests,
  assertOwner as assertMoOwner,
  readyForDoctor,
  releaseWorkup,
  takeOver,
  closeWithoutDoctor,
  reviewReports,
} from "../services/giniflow/moStation.js";
import {
  addCatalogTest,
  listCatalog,
  updateCatalogTest,
} from "../services/giniflow/testCatalog.js";
import {
  getMachineQueue,
  advanceMachineTest,
  getMachineReconciliation,
  addMachineTest,
  machineCandidates,
  removeMachineReport,
  assertOrderInStation,
  cancelMachineStart,
} from "../services/giniflow/machineStation.js";
import {
  getDoctorQueue,
  getConsult,
  startConsult,
  releaseConsult,
  saveCarePlan,
  decideProposal,
  visitOwnership,
  visitConsultantId,
  rowOwnership,
} from "../services/giniflow/doctorStation.js";
import {
  getVisitComplaints,
  addVisitComplaint,
  removeVisitComplaint,
  saveVisitHistory,
} from "../services/giniflow/visitComplaints.js";
import { getVisitAdvice, saveVisitAdvice } from "../services/giniflow/visitAdvice.js";
import { getVisitRxText, saveVisitRxText } from "../services/giniflow/visitRxText.js";
import {
  getDraft,
  seedDraftFromRegimen,
  addItem,
  updateItem,
  decideItem,
  removeItem,
  deleteItemPermanently,
  pauseItem,
  stopItem,
  resumeItem,
  searchMedicines,
  alternativesFor,
  addExternal,
  removeExternal,
} from "../services/giniflow/prescription.js";
import { moveRxItem, resetRxOrder } from "../services/medication/rxOrder.js";
import { checkVisit, acknowledge } from "../services/giniflow/interactions.js";
import { buildCard } from "../services/giniflow/medicineCard.js";
import {
  finalizeConsult,
  finalizePreview,
  fastPathFinalize,
  finalizeCheck,
} from "../services/giniflow/finalize.js";
import {
  openEdit,
  cancelEdit,
  saveEdit,
  editingVisitOf,
  visitOfRxItem,
  editState,
  saveEditNextVisit,
} from "../services/giniflow/consultEdit.js";
import {
  findPastPrescriptions,
  listPreviousPrescriptions,
} from "../services/giniflow/pastPrescriptions.js";
import {
  getPharmacyQueue,
  getPharmacyPatient,
  getHandoverPatient,
  markHandoverItem,
  markHandoverAll,
  dispenseItem,
  dispenseAll,
  endVisit,
  sendCardToPatient,
} from "../services/giniflow/pharmacyStation.js";
import { generateMedicineCardPdf } from "../services/giniflow/medicineCardPdf.js";
import { getStationSummary } from "../services/giniflow/stationSummary.js";
import {
  defaultPlan,
  arriveForAppointment,
  checkInWithJourney,
  getJourney,
  ensurePlan,
  addStep,
  reorderSteps,
  setStepStatus,
  syncLabStepsFromLab,
} from "../services/giniflow/journey.js";
import { changeVisitType, removeStep } from "../services/giniflow/journeyEdit.js";
import { changeConsultChoice } from "../services/giniflow/consultChoice.js";
import { saveVisitDates } from "../services/giniflow/visitDates.js";
import { sendFlowCheckin } from "../services/msg91.js";
import { syncBillingForVisitId, healthrayBillSteps } from "../services/giniflow/machineSync.js";
import { cancelTest, removeUnpaidTest } from "../services/giniflow/testCancel.js";
import { setOrderTeamNote } from "../services/giniflow/orderNotes.js";
import { rescheduleOrder } from "../services/giniflow/rescheduleOrder.js";
import { listCancelled, restoreTest } from "../services/giniflow/testRestore.js";
import { announceRequest } from "../services/billing/billingRequests.js";
import { getMachines } from "../services/giniflow/machineCatalog.js";
import { getFloorSettings, setFloorSetting } from "../services/giniflow/floorSettings.js";
import {
  followUpLoad,
  getAllFollowUpLimits,
  setFollowUpLimits,
} from "../services/giniflow/followUpLoad.js";
import {
  getHomeCollectionLimits,
  homeCollectionLoad,
  setHomeCollectionLimits,
} from "../services/giniflow/homeCollectionLoad.js";
import { machinesForStation } from "../../shared/machineStages.js";
import { LAB_ROOMS } from "../../shared/labStages.js";
import { LAB_SIDE } from "../../shared/labRoute.js";
import { machineCaseListOnly } from "../../shared/manualFloor.js";
import {
  searchTestNames,
  removeCaseReportAndReopen,
  removeReportAndReopen,
  saveResults,
  finishCaseWithoutRest,
  finishOrderWithoutRest,
} from "../services/giniflow/labResults.js";
import { labHistory, searchLabPatients } from "../services/giniflow/labHistory.js";
import { labReadings } from "../services/giniflow/labReadings.js";
import { getVisitTrend } from "../services/giniflow/markerTrend.js";
import { withResultProgress } from "../services/giniflow/labResultProgress.js";
import { typedCaseReport, typedOrderReport } from "../services/giniflow/labTypedReport.js";
import { finishedOrderReport } from "../services/giniflow/visitReports.js";
import { saveCompleteReport, savePrintCopy } from "../services/giniflow/labPrintCopy.js";
import { removeReportPdfs } from "../services/giniflow/labReportRemoval.js";
import { approveLabResults, saveLabDraft } from "../services/giniflow/labApprove.js";
import { isMachineOrder, resultsForm } from "../services/giniflow/labResultsForm.js";
import {
  issueLabReport,
  renewLabReportQr,
  stopLabReportQr,
} from "../services/lab/labReportIssue.js";
import {
  GINIFLOW_LAUNCHER_CAPABILITY,
  hasCapability,
  hasAnyCapability,
} from "../../shared/permissions.js";
import { visitChief } from "../services/assistedDoctor.js";
import { reopenSweptVisit } from "../services/giniflow/leftAt.js";

const router = Router();

router.use(stationSide);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REOPEN_ON_WRITE = {
  vitals: { capability: CAP.GINIFLOW_STATION_VITALS, actorRole: "vitals" },
  mo: { capability: CAP.GINIFLOW_STATION_MO, actorRole: "mo_sd" },
  doctor: { capability: CAP.GINIFLOW_STATION_DOCTOR, actorRole: "doctor" },
  rx: { capability: CAP.GINIFLOW_STATION_RX, actorRole: "nurse" },
  pharmacy: { capability: CAP.GINIFLOW_STATION_PHARMACY, actorRole: "pharmacy" },
};

router.param("visitId", async (req, _res, next, visitId) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const station = REOPEN_ON_WRITE[routePath(req).match(/^\/giniflow\/stations\/([a-z]+)\//)?.[1]];
  if (!station || !UUID_RE.test(visitId) || !hasCapability(req.doctor, station.capability)) {
    return next();
  }
  try {
    await reopenSweptVisit(visitId, {
      actorId: req.doctor?.doctor_id ?? null,
      actorRole: station.actorRole,
    });
    next();
  } catch (e) {
    next(e);
  }
});

const STATION_PATH = /^\/giniflow\/stations\/(doctor|mo)\//;

const RX_DESK_PATH = /^\/giniflow\/stations\/rx\//;
const SIDES = ["chief", "sd"];

const rxRefusal = (res, e) =>
  res
    .status(e.status || 409)
    .json({ error: e.message, reason: e.reason, ...(e.doctors && { doctors: e.doctors }) });

const viewerSide = async (req, visitId) => {
  if (!UUID_RE.test(visitId || "") || overridesOwnership(req)) return null;
  const pair = await consultsOf(pool, visitId);
  return SIDES.find((side) => pair?.[side].doctor_id === roomDoctorId(req)) ?? null;
};

const keepToOwnConsult = async (req, res, next, visitId) => {
  const side = await viewerSide(req, visitId);
  if (!side) {
    const asked = RX_DESK_PATH.test(routePath(req))
      ? SIDES.find((s) => s === req.query.doctor)
      : null;
    return asked ? atSide(asked, next) : next();
  }
  if (STATION_PATH.test(routePath(req)) && side !== currentSide()) return refuseOtherDoctor(res);
  return atSide(side, next);
};

router.param("visitId", (req, res, next, visitId) =>
  keepToOwnConsult(req, res, next, visitId).catch(next),
);

const MO_WORK_PATH =
  /^\/giniflow\/stations\/mo\/[^/]+\/(prescription|external-medicines|plan|rx-text|draft|proposals|suggestions|tests|tests-due|services|review-reports)(\/|$)/;

router.param("visitId", (req, _res, next, visitId) => {
  const writes = !["GET", "HEAD", "OPTIONS"].includes(req.method);
  if (
    !writes ||
    !UUID_RE.test(visitId) ||
    !MO_WORK_PATH.test(routePath(req)) ||
    !hasCapability(req.doctor, CAP.GINIFLOW_STATION_MO)
  ) {
    return next();
  }
  holdForFirstWriter(visitId, req.doctor?.doctor_id ?? null).then(() => next(), next);
});

const ROW_TABLE = [
  [/\/prescription\/items\//, "giniflow_rx_items", "itemId"],
  [/\/stations\/(?:doctor|mo)\/proposals\//, "giniflow_rx_proposals", "id"],
  [/\/stations\/doctor\/suggestions\//, "giniflow_plan_suggestions", "id"],
];

const keepToOwnRow = (param) => (req, res, next, rowId) => {
  const table = ROW_TABLE.find(([path, , key]) => key === param && path.test(routePath(req)))?.[1];
  if (!table || !STATION_PATH.test(routePath(req)) || !UUID_RE.test(rowId)) return next();
  consultOfRow(pool, table, rowId)
    .then((row) => {
      if (!row) return next();
      if (row.side && row.side !== currentSide()) return refuseOtherDoctor(res);
      return keepToOwnConsult(req, res, next, row.visitId);
    })
    .catch(next);
};

router.param("itemId", keepToOwnRow("itemId"));
router.param("id", keepToOwnRow("id"));

const resolveDate = async (raw) => raw || istToday();

const vitalsGate = requireCapability(CAP.GINIFLOW_STATION_VITALS);

// "Someone is already at your station" is a refusal the nurse can act on, so it
// reaches them as a 409 with the reason — not a 500 the toast cannot explain.
const vitalsError = (res, e, label) =>
  e?.status && e.status < 500
    ? res
        .status(e.status)
        .json({ error: e.message, ...(e.restUntil && { restUntil: e.restUntil }) })
    : handleError(res, e, label);

router.get(
  "/giniflow/stations/vitals/queue",
  vitalsGate,
  validateQuery(giniflowStationSearchGroupQuerySchema),
  async (req, res) => {
    try {
      const date = await resolveDate(req.query.date);
      const data = await getVitalsQueue(date, new Date(), undefined, {
        group: req.query.group ?? "all",
        q: req.query.q ?? null,
      });
      res.json({ date, ...data, serverTime: new Date().toISOString() });
    } catch (e) {
      handleError(res, e, "Gini Flow vitals queue");
    }
  },
);

router.get("/giniflow/stations/vitals/:visitId", vitalsGate, async (req, res) => {
  try {
    const patient = await getVitalsPatient(req.params.visitId);
    if (!patient) return res.status(404).json({ error: "Visit not found" });
    res.json(patient);
  } catch (e) {
    handleError(res, e, "Gini Flow vitals patient");
  }
});

// The allergy question, asked where the patient is already sitting down
// (24-ADDENDUM-V11-PLAN.md §5.1). Recorded against the patient, so every station
// reads the same answer.
router.post(
  "/giniflow/stations/vitals/:visitId/allergy",
  vitalsGate,
  validate(giniflowAllergySchema),
  async (req, res) => {
    try {
      res.json(
        await saveAllergy(req.params.visitId, {
          ...req.body,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow allergy");
    }
  },
);

router.post("/giniflow/stations/vitals/:visitId/start", vitalsGate, async (req, res) => {
  try {
    res.json(await startVitals(req.params.visitId, req.doctor?.doctor_id ?? null));
  } catch (e) {
    vitalsError(res, e, "Gini Flow vitals start");
  }
});

router.post("/giniflow/stations/vitals/:visitId/release", vitalsGate, async (req, res) => {
  try {
    res.json(await releaseVitals(req.params.visitId, req.doctor?.doctor_id ?? null));
  } catch (e) {
    vitalsError(res, e, "Gini Flow vitals release");
  }
});

router.post(
  "/giniflow/stations/vitals/:visitId/skip",
  vitalsGate,
  validate(giniflowVitalsSkipSchema),
  async (req, res) => {
    try {
      res.json(
        await skipVitals(req.params.visitId, {
          reason: req.body.reason,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      vitalsError(res, e, "Gini Flow vitals skip");
    }
  },
);

router.post(
  "/giniflow/stations/vitals/:visitId",
  vitalsGate,
  validate(giniflowVitalsSchema),
  async (req, res) => {
    try {
      const saved = await saveVitals(req.params.visitId, {
        ...req.body,
        actorId: req.doctor?.doctor_id ?? null,
      });
      res.json(saved);
    } catch (e) {
      vitalsError(res, e, "Gini Flow vitals save");
    }
  },
);

// ── Consultant station ──────────────────────────────────────────────────────
// docs/gini-flow/13-CONSULTANT-STATION-PLAN.md §11. The queue, the consult, and
// the two things the consultant writes before Finalize: the care plan and a
// decision on each of the MO's medicine proposals.

const doctorGate = requireCapability(CAP.GINIFLOW_STATION_DOCTOR);

// A consultant may OPEN another consultant's patient — the queue's second column
// exists so the floor can be seen whole — but may not write to them. Read-only
// in the UI is not enough on its own: the page is one URL, and anything that can
// be opened can be POSTed to. So every write below the visit is gated here.
//
// Unassigned patients are deliberately still writable. Nobody has claimed them,
// so opening one IS the claim, which is how the queue's "Mine" column already
// counts them.
// Admin overrides the whole rule. An admin holds every capability by definition
// (ROLES.ADMIN => ALL), and the point of the account is that nothing on the
// floor is closed to it — so ownership never makes an admin read-only.
const overridesOwnership = (req) => hasCapability(req.doctor?.role, CAP.ADMIN);
const roomDoctorId = (req) => req.assistedDoctor?.id ?? req.doctor?.doctor_id ?? null;
const visitRoomId = async (req, visitId) =>
  req.rxMoId ? ((await visitConsultantId(visitId)) ?? roomDoctorId(req)) : roomDoctorId(req);

const requireOwnVisit = async (req, res, next) => {
  if (overridesOwnership(req)) return next();
  try {
    const { found, readOnly, ownerName, twoConsults } = await visitOwnership(
      req.params.visitId,
      roomDoctorId(req),
    );
    if (req.rxMoId && !twoConsults) return next();
    if (!found) return res.status(404).json({ error: "Visit not found" });
    if (readOnly)
      return res.status(403).json({
        error: `${ownerName || "Another consultant"} is assigned to this patient — you have read-only access`,
        readOnly: true,
      });
    next();
  } catch (e) {
    handleError(res, e, "Gini Flow visit ownership");
  }
};

// Same rule for the row-keyed endpoints, which carry no :visitId of their own.
const requireOwnRow = (table, param) => async (req, res, next) => {
  if (overridesOwnership(req)) return next();
  try {
    const { found, readOnly, ownerName, twoConsults } = await rowOwnership(
      table,
      req.params[param],
      roomDoctorId(req),
    );
    if (req.rxMoId && !twoConsults) return next();
    if (!found) return res.status(404).json({ error: "Not found" });
    if (readOnly)
      return res.status(403).json({
        error: `${ownerName || "Another consultant"} is assigned to this patient — you have read-only access`,
        readOnly: true,
      });
    next();
  } catch (e) {
    handleError(res, e, "Gini Flow row ownership");
  }
};
const requireOwnRxItem = requireOwnRow("giniflow_rx_items", "itemId");
const requireOwnProposal = requireOwnRow("giniflow_rx_proposals", "id");
const requireOwnSuggestion = requireOwnRow("giniflow_plan_suggestions", "id");

// A clinical refusal the consultant can act on ("someone is already in the
// room", "rejecting needs a reason") is a 409 with the reason, never a 500.
const doctorError = (res, e, label) =>
  e?.status && e.status < 500
    ? res.status(e.status).json({ error: e.message })
    : handleError(res, e, label);

router.get(
  "/giniflow/stations/doctor/queue",
  doctorGate,
  validateQuery(giniflowDoctorQueueQuerySchema),
  async (req, res) => {
    try {
      const date = await resolveDate(req.query.date);
      const data = await getDoctorQueue(date, {
        doctorId: roomDoctorId(req),
        scope: req.rxMoId ? "mine" : req.query.scope || "mine",
        q: req.query.q,
        rxMoId: req.rxMoId ?? null,
        excludeConsultantId: req.assistedDoctor?.chief ? req.assistedDoctor.id : null,
      });
      res.json({ date, ...data, serverTime: new Date().toISOString() });
    } catch (e) {
      doctorError(res, e, "Gini Flow doctor queue");
    }
  },
);

router.get(
  "/giniflow/stations/doctor/past-prescriptions",
  doctorGate,
  validateQuery(giniflowPastPrescriptionsQuerySchema),
  async (req, res) => {
    try {
      const patients = await findPastPrescriptions(req.query.q, {
        doctorId: roomDoctorId(req),
        isAdmin: overridesOwnership(req),
      });
      res.json({ patients });
    } catch (e) {
      doctorError(res, e, "Gini Flow past prescriptions");
    }
  },
);

// The same panels and catalog the MO station orders from — one source, so the
// two stations cannot offer different tests. Gated on the consultant's own
// capability rather than borrowing the MO's.
router.get("/giniflow/stations/doctor/test-panels", doctorGate, async (req, res) => {
  try {
    // visitId is optional — without it the picker prices at the base catalogue,
    // which is right for a patient on no scheme and for any caller that has no
    // visit in hand.
    res.json(await getTestPanels(undefined, req.query.visitId || null));
  } catch (e) {
    doctorError(res, e, "Gini Flow doctor test panels");
  }
});

// The catalogue itself — the clinic's price list. Admin only, and the ONLY way
// a test becomes visible to every patient: what a consultant types during a
// consultation rides on that patient's order instead (see orderTests).
router.post(
  "/giniflow/test-catalog",
  requireCapability(CAP.ADMIN),
  validate(giniflowCatalogTestSchema),
  async (req, res) => {
    try {
      res.status(201).json(
        await addCatalogTest(req.body.name, {
          gloss: req.body.gloss ?? null,
          category: req.body.category ?? "lab",
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow add test to catalogue");
    }
  },
);

router.get(
  "/giniflow/test-catalog",
  requireCapability([CAP.ADMIN, CAP.LAB_TEST_CATALOG]),
  async (req, res) => {
    try {
      res.json({ tests: await listCatalog() });
    } catch (e) {
      handleError(res, e, "Gini Flow test catalogue");
    }
  },
);

router.patch(
  "/giniflow/test-catalog/:id",
  requireCapability(CAP.ADMIN),
  validate(giniflowCatalogTestPatchSchema),
  async (req, res) => {
    try {
      res.json(await updateCatalogTest(req.params.id, req.body));
    } catch (e) {
      handleError(res, e, "Gini Flow test catalogue update");
    }
  },
);

// Admin-toggleable floor behaviour (floorSettings.js) — one flag so far:
// whether samples-only patients show on the station screens and the board.
router.get("/giniflow/floor-settings", requireCapability(CAP.ADMIN), async (_req, res) => {
  try {
    res.json({ settings: await getFloorSettings() });
  } catch (e) {
    handleError(res, e, "Gini Flow floor settings");
  }
});

router.patch(
  "/giniflow/floor-settings/:key",
  requireCapability(CAP.ADMIN),
  validate(giniflowFloorSettingSchema),
  async (req, res) => {
    try {
      res.json({
        settings: await setFloorSetting(
          req.params.key,
          req.body.value,
          req.doctor?.doctor_id ?? null,
          undefined,
          { anyChief: overridesOwnership(req) },
        ),
      });
    } catch (e) {
      handleError(res, e, "Gini Flow floor setting update");
    }
  },
);

const followUpError = (res, e, label) =>
  e?.status && e.status < 500
    ? res.status(e.status).json({ error: e.message })
    : handleError(res, e, label);

const limitsBody = ({ physical, online }) => ({ limits: physical, onlineLimits: online });

router.get("/giniflow/follow-up-limits", requireCapability(CAP.ADMIN), async (_req, res) => {
  try {
    res.json(limitsBody(await getAllFollowUpLimits()));
  } catch (e) {
    followUpError(res, e, "Gini Flow follow-up limits");
  }
});

router.put(
  "/giniflow/follow-up-limits",
  requireCapability(CAP.ADMIN),
  validate(giniflowFollowUpLimitsSchema),
  async (req, res) => {
    try {
      res.json(limitsBody(await setFollowUpLimits(req.body, req.doctor?.doctor_id ?? null)));
    } catch (e) {
      followUpError(res, e, "Gini Flow follow-up limits update");
    }
  },
);

router.get("/giniflow/follow-up-load", async (req, res) => {
  try {
    res.json(
      await followUpLoad({
        from: req.query.from,
        to: req.query.to,
        visitId: req.query.visitId || null,
        patientId: req.query.patientId || null,
        doctorName: req.query.doctor || null,
        mode: req.query.mode || null,
      }),
    );
  } catch (e) {
    followUpError(res, e, "Gini Flow follow-up load");
  }
});

router.get("/giniflow/home-collection-limits", requireCapability(CAP.ADMIN), async (_req, res) => {
  try {
    res.json({ limits: await getHomeCollectionLimits({ refresh: true }) });
  } catch (e) {
    followUpError(res, e, "Home collection limits");
  }
});

router.put(
  "/giniflow/home-collection-limits",
  requireCapability(CAP.ADMIN),
  validate(homeCollectionLimitsSchema),
  async (req, res) => {
    try {
      res.json({
        limits: await setHomeCollectionLimits(req.body, req.doctor?.doctor_id ?? null),
      });
    } catch (e) {
      followUpError(res, e, "Home collection limits update");
    }
  },
);

router.get("/giniflow/home-collection-load", async (req, res) => {
  try {
    const { from, to, patientId } = req.query;
    res.json(await homeCollectionLoad({ from, to, patientId }));
  } catch (e) {
    followUpError(res, e, "Home collection load");
  }
});

// These two are declared BEFORE /doctor/:visitId on purpose: Express matches in
// order, so "/doctor/medicines" would otherwise be read as a visit id called
// "medicines" and fail inside a uuid comparison.
router.get(
  "/giniflow/stations/doctor/medicines",
  requireCapability([CAP.GINIFLOW_STATION_DOCTOR, CAP.RX_ORDER_SETTINGS]),
  validateQuery(giniflowMedSearchQuerySchema),
  async (req, res) => {
    try {
      res.json({ results: await searchMedicines(req.query.q) });
    } catch (e) {
      doctorError(res, e, "Gini Flow medicine search");
    }
  },
);

router.post(
  "/giniflow/stations/doctor/medicine-requests",
  requireCapability([CAP.GINIFLOW_STATION_DOCTOR, CAP.GINIFLOW_STATION_MO]),
  validate(pharmacyMedicineRequestSchema),
  async (req, res) => {
    try {
      res.json(await requestMedicine(req.body, req.doctor?.doctor_id ?? null));
    } catch (e) {
      doctorError(res, e, "Gini Flow medicine request");
    }
  },
);

// Same-class substitutes that are in stock. `known: false` means the inventory
// has never heard of this medicine — which the screen must say, rather than
// showing an empty list that reads as "no alternatives exist".
router.get("/giniflow/stations/doctor/medicines/alternatives", doctorGate, async (req, res) => {
  try {
    res.json(await alternativesFor(String(req.query.name || "")));
  } catch (e) {
    doctorError(res, e, "Gini Flow alternatives");
  }
});

router.get("/giniflow/stations/doctor/:visitId", doctorGate, async (req, res) => {
  try {
    // Decided here rather than in the browser so the page and the gate that
    // refuses its writes can never disagree about who owns this patient.
    const ownership = visitRoomId(req, req.params.visitId).then(async (room) => ({
      room,
      owned: await visitOwnership(req.params.visitId, room),
    }));
    ownership.catch(() => {});
    const consult = await getConsult(req.params.visitId);
    if (!consult) return res.status(404).json({ error: "Visit not found" });
    const { room, owned } = await ownership;
    if (owned.twoConsults && req.rxMoId)
      owned.readOnly = (await visitOwnership(req.params.visitId, roomDoctorId(req))).readOnly;
    const admin = overridesOwnership(req);
    const mine = [req.doctor?.doctor_id, room].filter((id) => id != null).map(Number);
    const isMine = (id) => id != null && mine.includes(Number(id));
    const editor =
      admin || [consult.assignedDoctorId, consult.assignedSdId, consult.finalizedBy].some(isMine);
    const editingMine = !!consult.editing && (admin || isMine(consult.editing.by));
    const readOnly = owned.readOnly && !admin && !editingMine;
    res.json({
      ...consult,
      canEdit: consult.finalized && consult.scribeRx && editor && !consult.editing,
      editingMine,
      readOnly,
      readOnlyOwner: readOnly ? owned.ownerName : null,
      serverTime: new Date().toISOString(),
    });
  } catch (e) {
    doctorError(res, e, "Gini Flow consult");
  }
});

router.get("/giniflow/stations/doctor/:visitId/prescriptions", doctorGate, async (req, res) => {
  try {
    res.json({ prescriptions: await listPreviousPrescriptions(req.params.visitId) });
  } catch (e) {
    doctorError(res, e, "Gini Flow previous prescriptions");
  }
});

router.get("/giniflow/stations/doctor/:visitId/trend/:marker", doctorGate, async (req, res) => {
  try {
    const trend = await getVisitTrend(req.params.visitId, req.params.marker);
    if (!trend) return res.status(404).json({ error: "Visit not found" });
    res.json(trend);
  } catch (e) {
    doctorError(res, e, "Gini Flow consult trend");
  }
});

router.post(
  "/giniflow/stations/doctor/:visitId/start",
  doctorGate,
  requireOwnVisit,
  async (req, res) => {
    try {
      res.json(
        await startConsult(req.params.visitId, req.doctor?.doctor_id ?? null, undefined, {
          consultantId: await visitRoomId(req, req.params.visitId),
        }),
      );
    } catch (e) {
      doctorError(res, e, "Gini Flow start consult");
    }
  },
);

router.post(
  "/giniflow/stations/doctor/:visitId/release",
  doctorGate,
  requireOwnVisit,
  async (req, res) => {
    try {
      res.json(await releaseConsult(req.params.visitId, req.doctor?.doctor_id ?? null));
    } catch (e) {
      doctorError(res, e, "Gini Flow release consult");
    }
  },
);

router.get("/giniflow/stations/doctor/:visitId/complaints", doctorGate, async (req, res) => {
  try {
    res.json(await getVisitComplaints(req.params.visitId));
  } catch (e) {
    doctorError(res, e, "Gini Flow complaints");
  }
});

router.post(
  "/giniflow/stations/doctor/:visitId/complaints",
  doctorGate,
  requireOwnVisit,
  validate(giniflowComplaintSchema),
  async (req, res) => {
    try {
      res.status(201).json(await addVisitComplaint(req.params.visitId, req.body.label));
    } catch (e) {
      doctorError(res, e, "Gini Flow add complaint");
    }
  },
);

router.get("/giniflow/stations/doctor/:visitId/advice", doctorGate, async (req, res) => {
  try {
    res.json(await getVisitAdvice(req.params.visitId));
  } catch (e) {
    doctorError(res, e, "Gini Flow advice");
  }
});

router.put(
  "/giniflow/stations/doctor/:visitId/advice",
  doctorGate,
  requireOwnVisit,
  validate(giniflowAdviceSchema),
  async (req, res) => {
    try {
      res.json(
        await saveVisitAdvice(req.params.visitId, req.body.advice, req.doctor?.doctor_id ?? null),
      );
    } catch (e) {
      doctorError(res, e, "Gini Flow advice");
    }
  },
);

router.get("/giniflow/stations/doctor/:visitId/rx-text/:field", doctorGate, async (req, res) => {
  try {
    res.json(await getVisitRxText(req.params.visitId, req.params.field));
  } catch (e) {
    doctorError(res, e, "Gini Flow Rx text");
  }
});

router.put(
  "/giniflow/stations/doctor/:visitId/rx-text/:field",
  doctorGate,
  requireOwnVisit,
  validate(giniflowRxTextSchema),
  async (req, res) => {
    try {
      res.json(
        await saveVisitRxText(
          req.params.visitId,
          req.params.field,
          req.body.text,
          req.doctor?.doctor_id ?? null,
        ),
      );
    } catch (e) {
      doctorError(res, e, "Gini Flow Rx text");
    }
  },
);

router.put(
  "/giniflow/stations/doctor/:visitId/history",
  doctorGate,
  requireOwnVisit,
  validate(giniflowHistorySchema),
  async (req, res) => {
    try {
      res.json(
        await saveVisitHistory(req.params.visitId, req.body.history, req.doctor?.doctor_id ?? null),
      );
    } catch (e) {
      doctorError(res, e, "Gini Flow history note");
    }
  },
);

router.delete(
  "/giniflow/stations/doctor/:visitId/complaints/:complaintId",
  doctorGate,
  requireOwnVisit,
  async (req, res) => {
    try {
      const complaintId = Number(req.params.complaintId);
      if (!Number.isInteger(complaintId) || complaintId <= 0) {
        return res.status(400).json({ error: "Invalid complaint" });
      }
      res.json(await removeVisitComplaint(req.params.visitId, complaintId));
    } catch (e) {
      doctorError(res, e, "Gini Flow remove complaint");
    }
  },
);

router.put(
  "/giniflow/stations/doctor/:visitId/care-plan",
  doctorGate,
  requireOwnVisit,
  validate(giniflowCarePlanSchema),
  async (req, res) => {
    try {
      res.json(await saveCarePlan(req.params.visitId, req.body, req.doctor?.doctor_id ?? null));
    } catch (e) {
      doctorError(res, e, "Gini Flow care plan");
    }
  },
);

router.patch(
  "/giniflow/stations/doctor/proposals/:id",
  doctorGate,
  requireOwnProposal,
  validate(giniflowProposalDecisionSchema),
  async (req, res) => {
    try {
      res.json(await decideProposal(req.params.id, req.body, req.doctor?.doctor_id ?? null));
    } catch (e) {
      doctorError(res, e, "Gini Flow proposal decision");
    }
  },
);

router.get("/giniflow/stations/doctor/:visitId/suggestions", doctorGate, async (req, res) => {
  try {
    res.json({ suggestions: await listSuggestions(req.params.visitId) });
  } catch (e) {
    doctorError(res, e, "Gini Flow Chief suggestions");
  }
});

router.patch(
  "/giniflow/stations/doctor/suggestions/:id",
  doctorGate,
  requireOwnSuggestion,
  validate(giniflowSuggestionDecisionSchema),
  async (req, res) => {
    try {
      res.json(await decideSuggestion(req.params.id, req.body, req.doctor?.doctor_id ?? null));
    } catch (e) {
      doctorError(res, e, "Gini Flow Chief suggestion decision");
    }
  },
);

// ── Consultant · prescription, card, finalize ───────────────────────────────
// docs/gini-flow/14-CONSULTANT-PRESCRIPTION-PLAN.md §9.

router.get("/giniflow/stations/doctor/:visitId/prescription", doctorGate, async (req, res) => {
  try {
    res.json(await getDraft(req.params.visitId));
  } catch (e) {
    doctorError(res, e, "Gini Flow prescription draft");
  }
});

// The interaction check over the combined list — this prescription plus the
// medicines another hospital started (24-ADDENDUM-V11-PLAN.md §5.2). Read on
// demand rather than folded into the draft: the draft is fetched on every
// keystroke of a medicine search, and this is not free.
router.get("/giniflow/stations/doctor/:visitId/interactions", doctorGate, async (req, res) => {
  try {
    res.json(await checkVisit(req.params.visitId));
  } catch (e) {
    doctorError(res, e, "Gini Flow interaction check");
  }
});

// Prescribing a severe interaction deliberately, with the reason on the record.
router.post(
  "/giniflow/stations/doctor/:visitId/interactions/ack",
  doctorGate,
  requireOwnVisit,
  validate(giniflowInteractionAckSchema),
  async (req, res) => {
    try {
      res.json(await acknowledge(req.params.visitId, req.body, req.user?.id ?? null));
    } catch (e) {
      doctorError(res, e, "Gini Flow interaction acknowledgement");
    }
  },
);

// Seeds the draft from what the patient is already taking. Not automatic: the
// consultant decides when the consultation starts writing.
router.post(
  "/giniflow/stations/doctor/:visitId/prescription/seed",
  doctorGate,
  requireOwnVisit,
  async (req, res) => {
    try {
      res.json(await seedDraftFromRegimen(req.params.visitId));
    } catch (e) {
      doctorError(res, e, "Gini Flow prescription seed");
    }
  },
);

// Reads a pasted prescription and hands back proposed rows. WRITES NOTHING —
// the consultant reviews the panel and presses Add, which goes through the
// ordinary add-item route below, duplicate guard and all.
router.post(
  "/giniflow/stations/doctor/:visitId/prescription/parse",
  doctorGate,
  requireOwnVisit,
  validate(giniflowRxPasteSchema),
  async (req, res) => {
    try {
      res.json(await parsePaste(req.params.visitId, req.body.text));
    } catch (e) {
      doctorError(res, e, "Gini Flow prescription paste");
    }
  },
);

router.post(
  "/giniflow/stations/doctor/:visitId/prescription/items",
  doctorGate,
  requireOwnVisit,
  validate(giniflowRxItemSchema, GINIFLOW_RX_LABELS),
  async (req, res) => {
    try {
      res.json(await addItem(req.params.visitId, req.body));
    } catch (e) {
      doctorError(res, e, "Gini Flow add medicine");
    }
  },
);

// Approve · Adjust · Reject on a proposed row (addendum v1.1 §3). Adjust is
// recorded by the PATCH below — editing a pending row is the decision — so this
// carries the two explicit ones.
router.post(
  "/giniflow/stations/doctor/prescription/items/:itemId/decide",
  doctorGate,
  requireOwnRxItem,
  validate(giniflowRxDecisionSchema),
  async (req, res) => {
    try {
      res.json(await decideItem(req.params.itemId, req.body, req.doctor?.doctor_id ?? null));
    } catch (e) {
      doctorError(res, e, "Gini Flow decide proposal");
    }
  },
);

router.patch(
  "/giniflow/stations/doctor/prescription/items/:itemId",
  doctorGate,
  requireOwnRxItem,
  validate(giniflowRxItemPatchSchema, GINIFLOW_RX_LABELS),
  async (req, res) => {
    try {
      res.json(
        await updateItem(req.params.itemId, {
          ...req.body,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      doctorError(res, e, "Gini Flow edit medicine");
    }
  },
);

router.delete(
  "/giniflow/stations/doctor/prescription/items/:itemId",
  doctorGate,
  requireOwnRxItem,
  async (req, res) => {
    try {
      res.json(await removeItem(req.params.itemId));
    } catch (e) {
      doctorError(res, e, "Gini Flow remove medicine");
    }
  },
);

router.delete(
  "/giniflow/stations/doctor/prescription/items/:itemId/permanent",
  doctorGate,
  requireOwnRxItem,
  async (req, res) => {
    try {
      res.json(await deleteItemPermanently(req.params.itemId, req.doctor?.doctor_id ?? null));
    } catch (e) {
      doctorError(res, e, "Gini Flow delete medicine permanently");
    }
  },
);

router.post(
  "/giniflow/stations/doctor/prescription/items/:itemId/pause",
  doctorGate,
  requireOwnRxItem,
  validate(giniflowRxPauseSchema),
  async (req, res) => {
    try {
      res.json(await pauseItem(req.params.itemId, req.body));
    } catch (e) {
      doctorError(res, e, "Gini Flow pause medicine");
    }
  },
);

router.post(
  "/giniflow/stations/doctor/prescription/items/:itemId/resume",
  doctorGate,
  requireOwnRxItem,
  async (req, res) => {
    try {
      res.json(await resumeItem(req.params.itemId));
    } catch (e) {
      doctorError(res, e, "Gini Flow resume medicine");
    }
  },
);

router.post(
  "/giniflow/stations/doctor/prescription/items/:itemId/stop",
  doctorGate,
  requireOwnRxItem,
  validate(giniflowRxStopSchema),
  async (req, res) => {
    try {
      res.json(await stopItem(req.params.itemId, req.body.reason));
    } catch (e) {
      doctorError(res, e, "Gini Flow stop medicine");
    }
  },
);

router.post(
  "/giniflow/stations/doctor/prescription/items/:itemId/move",
  doctorGate,
  requireOwnRxItem,
  validate(giniflowRxMoveSchema),
  async (req, res) => {
    try {
      res.json(await moveRxItem(req.params.itemId, req.body));
    } catch (e) {
      doctorError(res, e, "Gini Flow move medicine");
    }
  },
);

router.post(
  "/giniflow/stations/doctor/:visitId/prescription/order/reset",
  doctorGate,
  requireOwnVisit,
  async (req, res) => {
    try {
      res.json(await resetRxOrder(req.params.visitId));
    } catch (e) {
      doctorError(res, e, "Gini Flow reset medicine order");
    }
  },
);

router.post(
  "/giniflow/stations/doctor/:visitId/external",
  doctorGate,
  requireOwnVisit,
  validate(giniflowExternalMedSchema, GINIFLOW_RX_LABELS),
  async (req, res) => {
    try {
      const draft = await getDraft(req.params.visitId);
      res.json(await addExternal(draft.patientId, req.body));
    } catch (e) {
      doctorError(res, e, "Gini Flow add external medicine");
    }
  },
);

router.delete(
  "/giniflow/stations/doctor/:visitId/external/:medicationId",
  doctorGate,
  requireOwnVisit,
  async (req, res) => {
    try {
      const medicationId = Number(req.params.medicationId);
      if (!Number.isInteger(medicationId) || medicationId <= 0) {
        return res.status(400).json({ error: "Choose a medicine to remove" });
      }
      const draft = await getDraft(req.params.visitId);
      res.json(await removeExternal(draft.patientId, medicationId));
    } catch (e) {
      doctorError(res, e, "Gini Flow remove external medicine");
    }
  },
);

router.post(
  "/giniflow/stations/doctor/:visitId/tests",
  doctorGate,
  requireOwnVisit,
  validate(giniflowOrderTestsSchema),
  async (req, res) => {
    try {
      res.json(
        await orderTests(req.params.visitId, {
          urgency: req.body.urgency,
          tests: req.body.tests,
          customTests: req.body.customTests,
          note: req.body.note,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      doctorError(res, e, "Gini Flow doctor order tests");
    }
  },
);

router.get(
  "/giniflow/stations/doctor/:visitId/tests-due",
  doctorGate,
  requireOwnVisit,
  async (req, res) => {
    try {
      res.json(await getBillTestsDue(req.params.visitId));
    } catch (e) {
      doctorError(res, e, "Gini Flow doctor tests due");
    }
  },
);

router.post(
  "/giniflow/stations/doctor/:visitId/tests-due",
  doctorGate,
  requireOwnVisit,
  validate(giniflowTestsDueDecisionSchema),
  async (req, res) => {
    try {
      res.json(
        await decideTestsDue(req.params.visitId, {
          ...req.body,
          actorId: req.doctor?.doctor_id ?? null,
          station: "doctor",
        }),
      );
    } catch (e) {
      doctorError(res, e, "Gini Flow doctor tests due decision");
    }
  },
);

// The card, printed. Server-side because window.print() prints the whole
// consultation screen, and what the patient carries home is the schedule alone.
router.get("/giniflow/stations/doctor/:visitId/medicine-card.pdf", doctorGate, async (req, res) => {
  try {
    const { pdf, fileName } = await generateMedicineCardPdf(req.params.visitId);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${fileName}"`);
    res.send(Buffer.from(pdf));
  } catch (e) {
    handleError(res, e, "Gini Flow medicine card PDF");
  }
});

router.get("/giniflow/stations/doctor/:visitId/medicine-card", doctorGate, async (req, res) => {
  try {
    const draft = await getDraft(req.params.visitId);
    res.json(await buildCard(draft.patientId, undefined, { visitId: req.params.visitId }));
  } catch (e) {
    doctorError(res, e, "Gini Flow medicine card");
  }
});

router.get("/giniflow/stations/doctor/:visitId/finalize", doctorGate, async (req, res) => {
  try {
    res.json(await finalizePreview(req.params.visitId));
  } catch (e) {
    doctorError(res, e, "Gini Flow finalize preview");
  }
});

// The 30-second visit (addendum v1.1 §2). One endpoint, because a network drop
// between "order tests" and "finalize" must not leave a patient billed for a
// panel and still sitting in the room.
router.post(
  "/giniflow/stations/doctor/:visitId/fast-finalize",
  doctorGate,
  requireOwnVisit,
  async (req, res) => {
    try {
      res.json(
        await fastPathFinalize(req.params.visitId, req.doctor?.doctor_id ?? null, undefined, {
          consultantId: await visitRoomId(req, req.params.visitId),
        }),
      );
    } catch (e) {
      doctorError(res, e, "Gini Flow fast path");
    }
  },
);

router.post(
  "/giniflow/stations/doctor/:visitId/finalize",
  doctorGate,
  requireOwnVisit,
  validate(giniflowFinalizeSchema),
  async (req, res) => {
    try {
      res.json(
        await finalizeConsult(req.params.visitId, req.doctor?.doctor_id ?? null, undefined, {
          consultantId: await visitRoomId(req, req.params.visitId),
          interactionReason: req.body.interactionReason ?? null,
          doctorDecides: true,
          requireLabPlan: true,
        }),
      );
    } catch (e) {
      doctorError(res, e, "Gini Flow finalize");
    }
  },
);

const removeOrderedTest = (req, stationLabel) =>
  removeUnpaidTest({
    visitId: req.params.visitId,
    orderId: req.params.orderId,
    testId: req.body.testId,
    reason: req.body.reason,
    note: req.body.note,
    stationLabel,
    actorId: req.doctor?.doctor_id ?? null,
    actorRole: req.doctor?.role || null,
  });

const rescheduleOrderedTests = (req, stationLabel) =>
  rescheduleOrder({
    visitId: req.params.visitId,
    orderId: req.params.orderId,
    urgency: req.body.urgency,
    stationLabel,
    actorId: req.doctor?.doctor_id ?? null,
    actorRole: req.doctor?.role || null,
  });

const saveOrderNote = (req) =>
  setOrderTeamNote({
    visitId: req.params.visitId,
    orderId: req.params.orderId,
    note: req.body.note,
    actorId: req.doctor?.doctor_id ?? null,
  });

router.post(
  "/giniflow/stations/doctor/:visitId/tests/:orderId/remove",
  doctorGate,
  requireOwnVisit,
  validate(giniflowRemoveOrderedTestSchema),
  async (req, res) => {
    try {
      res.json(await removeOrderedTest(req, "doctor"));
    } catch (e) {
      doctorError(res, e, "Gini Flow doctor remove test");
    }
  },
);

router.post(
  "/giniflow/stations/doctor/:visitId/tests/:orderId/reschedule",
  doctorGate,
  requireOwnVisit,
  validate(giniflowRescheduleOrderSchema),
  async (req, res) => {
    try {
      res.json(await rescheduleOrderedTests(req, "doctor"));
    } catch (e) {
      doctorError(res, e, "Gini Flow doctor reschedule tests");
    }
  },
);

router.put(
  "/giniflow/stations/doctor/:visitId/tests/:orderId/note",
  doctorGate,
  requireOwnVisit,
  validate(giniflowOrderNoteSchema),
  async (req, res) => {
    try {
      res.json(await saveOrderNote(req));
    } catch (e) {
      doctorError(res, e, "Gini Flow doctor test note");
    }
  },
);

const editActor = (req) => ({
  actorId: req.doctor?.doctor_id ?? null,
  isAdmin: overridesOwnership(req),
});

router.post("/giniflow/stations/doctor/:visitId/edit", doctorGate, async (req, res) => {
  try {
    res.json(await openEdit(req.params.visitId, editActor(req)));
  } catch (e) {
    doctorError(res, e, "Gini Flow edit consultation");
  }
});

router.post("/giniflow/stations/doctor/:visitId/edit/cancel", doctorGate, async (req, res) => {
  try {
    res.json(await cancelEdit(req.params.visitId, editActor(req)));
  } catch (e) {
    doctorError(res, e, "Gini Flow cancel consultation edit");
  }
});

router.post(
  "/giniflow/stations/doctor/:visitId/edit/save",
  doctorGate,
  validate(giniflowConsultEditSaveSchema),
  async (req, res) => {
    try {
      res.json(
        await saveEdit(req.params.visitId, {
          ...editActor(req),
          reason: req.body.reason,
          doctorDecides: true,
        }),
      );
    } catch (e) {
      doctorError(res, e, "Gini Flow save consultation edit");
    }
  },
);

const OTHER_CONSULTANT_WAITING = new Set(["ready_for_doctor", "with_doctor"]);

const otherConsultantPatients = async (req, date, q) => {
  const { groups } = await getDoctorQueue(date, {
    doctorId: roomDoctorId(req),
    rxMoId: req.rxMoId,
    excludeConsultantId: req.assistedDoctor.id,
    q,
  });
  const seen = new Set();
  return Object.values(groups)
    .flat()
    .filter((card) => !seen.has(card.visitId) && seen.add(card.visitId));
};

// ── Launcher ────────────────────────────────────────────────────────────────
// Every station's count in one call, filtered to the stations this role may
// open. A tile that appears and then 403s is worse than no tile.
router.get(
  "/giniflow/stations/summary",
  validateQuery(giniflowDateQuerySchema),
  async (req, res) => {
    try {
      const date = await resolveDate(req.query.date);
      const allowed = Object.fromEntries(
        Object.entries(GINIFLOW_LAUNCHER_CAPABILITY).filter(([, cap]) =>
          hasCapability(req.doctor, cap),
        ),
      );
      const summary = await getStationSummary(date, undefined, { stations: Object.keys(allowed) });
      if (req.rxMoId && req.assistedDoctor?.chief) {
        const queue = await getMoQueue(date, roomDoctorId(req), null, undefined, undefined, {
          rxMoId: req.rxMoId,
          chiefId: req.assistedDoctor.id,
        });
        const others = await otherConsultantPatients(req, date, null);
        const othersWaiting = others.filter((c) => OTHER_CONSULTANT_WAITING.has(c.status)).length;
        const waiting = queue.counters.withMe + queue.counters.waitingForMe + othersWaiting;
        const assigned = queue.total + others.length;
        summary.mo_sd = {
          count: waiting,
          assigned,
          label: assigned
            ? `${assigned} assigned to you · ${waiting} waiting`
            : "0 assigned to you",
          tone: waiting ? "red" : "teal",
        };
      } else if (req.rxMoId) {
        delete summary.mo_sd;
      }
      if (req.rxMoId) {
        const { counts } = await getDoctorQueue(date, {
          doctorId: roomDoctorId(req),
          rxMoId: req.rxMoId,
          excludeConsultantId: req.assistedDoctor?.chief ? req.assistedDoctor.id : null,
        });
        const waiting = (counts.resultsReady || 0) + (counts.withMe || 0);
        const assigned = counts.total || 0;
        summary.doctor = {
          count: waiting,
          assigned,
          label: assigned
            ? `${assigned} assigned to you · ${waiting} waiting`
            : "0 assigned to you",
          tone: waiting ? "red" : "teal",
        };
      }
      res.json({
        date,
        stations: Object.fromEntries(
          Object.keys(allowed)
            .filter((k) => !req.rxMoId || k in summary)
            .map((k) => [k, summary[k]]),
        ),
        bottleneck: req.rxMoId ? null : summary.bottleneck,
        serverTime: new Date().toISOString(),
      });
    } catch (e) {
      handleError(res, e, "Gini Flow station summary");
    }
  },
);

// ── Reception ───────────────────────────────────────────────────────────────
const receptionGate = requireCapability(CAP.GINIFLOW_STATION_RECEPTION);
const cancelGate = requireCapability(CAP.GINIFLOW_TEST_CANCEL);
const arrivalBillGate = [receptionGate, requireCapability(CAP.BILLING_DESK)];
const deskCtx = (req) => ({ ...auditContext(req), role: req.doctor?.role ?? null });

router.get(
  "/giniflow/stations/reception/:visitId/arrival-bill",
  arrivalBillGate,
  async (req, res) => {
    try {
      const skip = String(req.query.skip || "")
        .split(",")
        .map((id) => id.trim())
        .filter((id) => /^[0-9a-f-]{36}$/i.test(id));
      const ids = (key) =>
        String(req.query[key] || "")
          .split(",")
          .map(Number)
          .filter((id) => Number.isInteger(id) && id > 0);
      res.json(
        await arrivalBillPreview(
          req.params.visitId,
          { skip, add: ids("add"), remove: ids("remove") },
          deskCtx(req),
        ),
      );
    } catch (e) {
      handleError(res, e, "Arrival bill");
    }
  },
);

router.post(
  "/giniflow/stations/reception/:visitId/arrival-bill/preview",
  arrivalBillGate,
  validate(giniflowArrivalBillPreviewSchema),
  async (req, res) => {
    try {
      const { skip, add, remove, visitTypeId, steps } = req.body;
      res.json(
        await arrivalBillPreview(
          req.params.visitId,
          { skip, add, remove, plan: { visitTypeId, steps } },
          deskCtx(req),
        ),
      );
    } catch (e) {
      handleError(res, e, "Arrival bill");
    }
  },
);

router.post(
  "/giniflow/stations/reception/:visitId/arrival-bill",
  arrivalBillGate,
  validate(giniflowArrivalBillSchema),
  async (req, res) => {
    try {
      res.json(await commitArrivalBill(req.params.visitId, req.body, deskCtx(req)));
    } catch (e) {
      handleError(res, e, "Arrival bill");
    }
  },
);

const mayCancelAny = (req) => hasCapability(req.doctor, CAP.GINIFLOW_TEST_CANCEL_ANY);

const cancelRoute =
  (
    label,
    targetOf,
    { source = "station", expectKind = null, before = null, stationLabel = null } = {},
  ) =>
  async (req, res) => {
    try {
      if (before) await before(req);
      const fromProcessingRoom = req.labRoom === LAB_ROOMS.PROCESSING;
      const result = await cancelTest({
        target: targetOf(req),
        reason: req.body.reason,
        note: req.body.note,
        refundAmount: req.body.refundAmount ?? null,
        source,
        expectKind,
        stationLabel:
          stationLabel ??
          (source === "reception" ? "reception" : fromProcessingRoom ? "lab processing" : null),
        fromProcessingRoom,
        cancelAny: mayCancelAny(req),
        actorId: req.doctor?.doctor_id ?? null,
        actorRole: req.doctor?.role || null,
      });
      for (const refund of result.refunds || []) {
        if (refund.status === "raised") announceRequest("created", refund.request_id);
        if (refund.status === "approved") announceRequest("approved", refund.request_id);
      }
      res.json(result);
    } catch (e) {
      handleError(res, e, label);
    }
  };

router.get(
  "/giniflow/stations/reception/queue",
  receptionGate,
  validateQuery(giniflowReceptionQueueQuerySchema),
  async (req, res) => {
    try {
      const date = await resolveDate(req.query.date);
      const data = await labelOutsourcedPayments(
        await getPaymentQueue(date, undefined, { q: req.query.q || "" }),
      );
      res.json({ date, ...data, serverTime: new Date().toISOString() });
    } catch (e) {
      handleError(res, e, "Gini Flow reception queue");
    }
  },
);

router.get("/giniflow/stations/reception/catalog", receptionGate, async (req, res) => {
  try {
    res.json({ tests: await getTestCatalog() });
  } catch (e) {
    handleError(res, e, "Gini Flow test catalog");
  }
});

router.get(
  "/giniflow/stations/reception/healthray/bill",
  receptionGate,
  validateQuery(giniflowHealthrayBillQuerySchema),
  async (req, res) => {
    try {
      res.json(await healthrayBillSteps(req.query.patientId));
    } catch (e) {
      console.error("Gini Flow reception HealthRay bill:", e.message);
      res.json({ status: "error", error: e.message, labTests: [], machines: [], steps: [] });
    }
  },
);

router.get(
  "/giniflow/stations/reception/history-tests",
  receptionGate,
  validateQuery(giniflowHistoryTestsQuerySchema),
  async (req, res) => {
    try {
      const { patientId, visitId } = req.query;
      res.json({ keys: await historyTestsForPatient(patientId, visitId) });
    } catch (e) {
      handleError(res, e, "Gini Flow tests with history");
    }
  },
);

router.get(
  "/giniflow/stations/reception/arrivals",
  receptionGate,
  validateQuery(giniflowArrivalsQuerySchema),
  async (req, res) => {
    try {
      const date = await resolveDate(req.query.date);
      const data = await getArrivals(date, req.query.q || "");
      res.json({ date, ...data, serverTime: new Date().toISOString() });
    } catch (e) {
      handleError(res, e, "Gini Flow arrivals");
    }
  },
);

// Who the desk can put on the floor by hand. Scoped to a search and capped, so
// it cannot become a back-door patient directory.
router.get(
  "/giniflow/stations/reception/walk-in/search",
  receptionGate,
  validateQuery(giniflowSearchQuerySchema),
  async (req, res) => {
    try {
      const date = await resolveDate(req.query.date);
      res.json({
        date,
        results: await searchWalkInPatients(date, req.query.q, req.doctor?.role),
      });
    } catch (e) {
      handleError(res, e, "Gini Flow walk-in search");
    }
  },
);

router.post(
  "/giniflow/stations/reception/walk-in",
  receptionGate,
  validate(giniflowWalkInSchema),
  async (req, res) => {
    try {
      const created = await checkInWalkIn(
        {
          patientId: req.body.patientId,
          appointmentId: req.body.appointmentId ?? null,
          force: req.body.force,
          role: req.doctor?.role,
          actor: blockActor(req),
        },
        req.doctor?.doctor_id ?? null,
      );
      // Nothing else runs here. The journey panel is already open with its type
      // suggested by the search that found this patient, and a query that fails
      // AFTER the visit exists is how a desk gets told "could not check in"
      // about a patient who is now on the floor.
      res.json(created);
    } catch (e) {
      if (e.blocked) return res.status(409).json(blockedResponse(e.blocked));
      handleError(res, e, "Gini Flow walk-in check-in");
    }
  },
);

router.post(
  "/giniflow/stations/reception/expected/:appointmentId/open",
  receptionGate,
  async (req, res) => {
    const appointmentId = Number(req.params.appointmentId);
    if (!Number.isInteger(appointmentId) || appointmentId <= 0)
      return res.status(400).json({ error: "Choose a patient from the expected list." });
    try {
      res.json({ arrival: await openExpected(appointmentId) });
    } catch (e) {
      handleError(res, e, "Gini Flow open expected patient");
    }
  },
);

router.post("/giniflow/stations/reception/:visitId/arrived", receptionGate, async (req, res) => {
  try {
    res.json(await markArrived(req.params.visitId, req.doctor?.doctor_id ?? null));
  } catch (e) {
    handleError(res, e, "Gini Flow mark arrived");
  }
});

router.post("/giniflow/stations/reception/:visitId/no-show", receptionGate, async (req, res) => {
  try {
    res.json(await markNoShow(req.params.visitId, req.doctor?.doctor_id ?? null));
  } catch (e) {
    handleError(res, e, "Gini Flow mark no-show");
  }
});

router.post(
  "/giniflow/stations/reception/:visitId/cancel",
  receptionGate,
  validate(giniflowCancelSchema),
  async (req, res) => {
    try {
      res.json(
        await markCancelled(req.params.visitId, req.body.reason, req.doctor?.doctor_id ?? null),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow cancel visit");
    }
  },
);

router.post(
  "/giniflow/stations/reception/:visitId/back-for-tests",
  receptionGate,
  validate(giniflowBackForTestsSchema),
  async (req, res) => {
    try {
      res.json(
        await orderTests(req.params.visitId, {
          urgency: "today",
          tests: req.body.tests,
          customTests: req.body.customTests,
          actorId: req.doctor?.doctor_id ?? null,
          byReception: true,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow back for tests");
    }
  },
);

router.post(
  "/giniflow/stations/reception/:visitId/home-sample",
  receptionGate,
  validate(homeSampleRecordSchema),
  async (req, res) => {
    try {
      res.json(
        await saveHomeSample(req.params.visitId, req.body, {
          actorId: req.doctor?.doctor_id ?? null,
          role: req.doctor?.role ?? null,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow home sample");
    }
  },
);

router.get(
  "/giniflow/stations/reception/:visitId/home-sample/history",
  receptionGate,
  async (req, res) => {
    try {
      res.json({ history: await homeSampleHistory(req.params.visitId) });
    } catch (e) {
      handleError(res, e, "Gini Flow home sample history");
    }
  },
);

const labSiteGate = requireCapability([CAP.BILLING_DESK, CAP.GINIFLOW_STATION_LAB_COLLECT]);

router.get("/giniflow/stations/lab-site/:visitId", labSiteGate, async (req, res) => {
  try {
    res.json(await labSiteOf(req.params.visitId));
  } catch (e) {
    handleError(res, e, "Gini Flow lab sample category");
  }
});

router.post(
  "/giniflow/stations/lab-site/:visitId",
  labSiteGate,
  validate(labSiteSchema),
  async (req, res) => {
    try {
      res.json(
        await setLabSite(req.params.visitId, req.body.site, {
          actorId: req.doctor?.doctor_id ?? null,
          actorName: (req.doctor?.short_name || req.doctor?.doctor_name || "").trim() || null,
          atCheckIn: Boolean(req.body.atCheckIn),
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow set lab sample category");
    }
  },
);

router.post("/giniflow/stations/reception/:visitId/undo", receptionGate, async (req, res) => {
  try {
    res.json(await undoArrival(req.params.visitId, req.doctor?.doctor_id ?? null));
  } catch (e) {
    handleError(res, e, "Gini Flow undo arrival");
  }
});

router.post(
  "/giniflow/stations/reception/charges/:chargeId/cancel",
  receptionGate,
  cancelGate,
  validate(giniflowTestCancelSchema),
  cancelRoute("Gini Flow cancel HealthRay charge", (req) => ({ chargeId: req.params.chargeId }), {
    source: "reception",
  }),
);

router.post(
  "/giniflow/stations/reception/case/cancel-test",
  receptionGate,
  cancelGate,
  validate(giniflowCaseCancelSchema),
  cancelRoute(
    "Gini Flow reception cancel HealthRay lab case",
    (req) => ({ caseNos: req.body.caseNos, patientId: req.body.patientId, date: req.body.date }),
    { source: "reception" },
  ),
);

router.post(
  "/giniflow/stations/reception/:orderId/cancel-test",
  receptionGate,
  cancelGate,
  validate(giniflowTestCancelSchema),
  cancelRoute(
    "Gini Flow reception cancel test",
    (req) => ({ orderId: req.params.orderId, testId: req.body.testId, caseNos: req.body.caseNos }),
    { source: "reception" },
  ),
);

router.post(
  "/giniflow/stations/reception/charges/:chargeId/clear",
  receptionGate,
  async (req, res) => {
    try {
      res.json(await clearCharge(req.params.chargeId, { actorId: req.doctor?.doctor_id ?? null }));
    } catch (e) {
      handleError(res, e, "Gini Flow clear HealthRay charge");
    }
  },
);

router.post(
  "/giniflow/stations/reception/:orderId/clear",
  receptionGate,
  validate(giniflowPaymentSchemaChecked),
  async (req, res) => {
    try {
      res.json(
        await clearPayment(req.params.orderId, {
          method: req.body.method,
          actorId: req.doctor?.doctor_id ?? null,
          actorRole: req.doctor?.role || "reception",
          amountPaid: req.body.amountPaid,
          amountClaimed: req.body.amountClaimed,
          insurer: req.body.insurer,
          policyNo: req.body.policyNo,
          claimNo: req.body.claimNo,
          note: req.body.note,
          version: req.body.version,
          confirmNotOnBill: req.body.confirmNotOnBill === true,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow clear payment");
    }
  },
);

// ── The patient's journey ───────────────────────────────────────────────────
// docs/gini-flow/29-RECEPTION-JOURNEY-PLAN.md. Reception picks a visit type and
// confirms the stops before the arrival completes; the plan then shows on the
// floor and to the patient. Reading is open to anyone who can see the board, so
// a station can show what the patient is here for; writing is reception's, and
// the coordinator's for a journey that changes mid-visit.
const journeyEditGate = requireCapability([
  CAP.GINIFLOW_STATION_RECEPTION,
  CAP.GINIFLOW_MANAGE_QUEUE,
]);

router.get(
  "/giniflow/journey/plan/:visitTypeId",
  requireCapability(CAP.GINIFLOW_VIEW),
  async (req, res) => {
    try {
      res.json(await defaultPlan(req.params.visitTypeId));
    } catch (e) {
      handleError(res, e, "Gini Flow journey plan");
    }
  },
);

router.get("/giniflow/journey/:visitId", requireCapability(CAP.GINIFLOW_VIEW), async (req, res) => {
  try {
    // A patient the HealthRay sync checked in never passed this screen, so the
    // plan is seeded the first time anyone looks rather than left empty, and the
    // lab's own record is read back onto it — the counter and the sample are
    // stops nobody on this side works.
    await ensurePlan(req.params.visitId);
    await syncLabStepsFromLab(pool, req.params.visitId);
    res.json(await getJourney(req.params.visitId));
  } catch (e) {
    handleError(res, e, "Gini Flow journey");
  }
});

router.post(
  "/giniflow/stations/reception/:visitId/arrive-for-appointment",
  receptionGate,
  validate(giniflowCheckinSchema),
  async (req, res) => {
    try {
      res.json(
        await arriveForAppointment(req.params.visitId, {
          visitTypeId: req.body.visitTypeId,
          steps: req.body.steps,
          actorId: req.doctor?.doctor_id ?? null,
          actorRole: req.doctor?.role || "reception",
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow arrive for appointment");
    }
  },
);

router.post("/giniflow/stations/reception/:visitId/lab-only", receptionGate, async (req, res) => {
  try {
    res.json(
      await changeToLabOnly(req.params.visitId, {
        actorId: req.doctor?.doctor_id ?? null,
        role: req.doctor?.role || "reception",
        ip: req.ip,
      }),
    );
  } catch (e) {
    handleError(res, e, "Gini Flow change to lab only");
  }
});

router.post(
  "/giniflow/stations/reception/:visitId/checkin",
  receptionGate,
  validate(giniflowCheckinSchema),
  async (req, res) => {
    try {
      const result = await checkInWithJourney(req.params.visitId, {
        visitTypeId: req.body.visitTypeId,
        steps: req.body.steps,
        actorId: req.doctor?.doctor_id ?? null,
        actorRole: req.doctor?.role || "reception",
      });

      // Best-effort, after the check-in is already safe: a message that fails
      // must never cost the arrival. Same rule /flow/checkin has.
      let whatsappSent = false;
      let whatsappRefused = false;
      if (req.body.sendWhatsapp && result.visitToken) {
        try {
          const who = await pool.query(
            `SELECT p.id, p.name, p.phone, p.file_no, d.short_name AS doctor
               FROM giniflow_visits v
               JOIN patients p ON p.id = v.patient_id
               LEFT JOIN doctors d ON d.id = COALESCE(v.assigned_doctor_id, v.assigned_sd_id)
              WHERE v.id = $1 AND NOT COALESCE(p.is_blocked, FALSE)`,
            [req.params.visitId],
          );
          const patient = who.rows[0];
          whatsappRefused = await messagesRefused(patient?.id);
          if (patient?.phone && !whatsappRefused) {
            const proto = req.headers["x-forwarded-proto"] || req.protocol || "https";
            const doneBy = new Date(
              Date.now() + (result.plannedTotalMin || 0) * 60000,
            ).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
            const sent = await sendFlowCheckin(patient.phone, {
              patient_name: (patient.name || "").split(" ")[0],
              file_number: patient.file_no,
              doctor_name: patient.doctor || "your care team",
              estimate_min: result.plannedTotalMin || 0,
              est_completion_time: doneBy,
              visit_link: `${proto}://${req.get("host")}/visit/${result.visitToken}`,
            });
            whatsappSent = !!sent?.ok;
            if (whatsappSent) {
              await pool.query(`UPDATE giniflow_visits SET whatsapp_sent = TRUE WHERE id = $1`, [
                req.params.visitId,
              ]);
            }
          }
        } catch (waErr) {
          console.error("Gini Flow check-in WhatsApp failed:", waErr.message);
        }
      }
      res.json({ ...result, whatsappSent, whatsappRefused });
      if (machineCaseListOnly()) {
        syncBillingForVisitId(req.params.visitId).catch((billErr) =>
          console.error("Gini Flow check-in billing sync failed:", billErr.message),
        );
      }
    } catch (e) {
      handleError(res, e, "Gini Flow check-in");
    }
  },
);

router.post(
  "/giniflow/journey/:visitId/steps",
  journeyEditGate,
  validate(giniflowJourneyStepSchema),
  async (req, res) => {
    try {
      res.json(
        await addStep(req.params.visitId, req.body, {
          actorId: req.doctor?.doctor_id ?? null,
          actorRole: req.doctor?.role || "reception",
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow journey add step");
    }
  },
);

// Lab Billing is the counter, so it is reception's to tick and admin's to
// correct — not the coordinator's, who holds the rest of the journey through
// GINIFLOW_MANAGE_QUEUE but takes no money (34-LAB-BILLING-STEP-PLAN.md §3).
const mayTickStep = async (req, stepId) => {
  const { rows } = await pool.query(
    `SELECT step_catalog_id FROM giniflow_visit_steps WHERE id = $1`,
    [stepId],
  );
  if (rows[0]?.step_catalog_id !== "lab_billing") return true;
  return hasAnyCapability(req.doctor?.role, [CAP.GINIFLOW_STATION_RECEPTION, CAP.ADMIN]);
};

router.patch(
  "/giniflow/journey/steps/:stepId",
  journeyEditGate,
  validate(giniflowStepStatusSchema),
  async (req, res) => {
    try {
      if (!(await mayTickStep(req, req.params.stepId))) {
        return res.status(403).json({ error: "Lab Billing is reception's to record" });
      }
      res.json(await setStepStatus(req.params.stepId, req.body.status));
    } catch (e) {
      handleError(res, e, "Gini Flow journey step status");
    }
  },
);

router.delete("/giniflow/journey/steps/:stepId", journeyEditGate, async (req, res) => {
  try {
    if (!(await mayTickStep(req, req.params.stepId))) {
      return res.status(403).json({ error: "Lab Billing is reception's to remove" });
    }
    res.json(await removeStep(req.params.stepId, { actorId: req.doctor?.doctor_id ?? null }));
  } catch (e) {
    handleError(res, e, "Gini Flow journey remove step");
  }
});

router.post(
  "/giniflow/journey/:visitId/order",
  journeyEditGate,
  validate(giniflowJourneyOrderSchema),
  async (req, res) => {
    try {
      res.json(await reorderSteps(req.params.visitId, req.body.stepIds));
    } catch (e) {
      handleError(res, e, "Gini Flow journey reorder");
    }
  },
);

router.put(
  "/giniflow/journey/:visitId/visit-type",
  journeyEditGate,
  validate(giniflowVisitTypeSchema),
  async (req, res) => {
    try {
      res.json(
        await changeVisitType(req.params.visitId, {
          visitTypeId: req.body.visitTypeId,
          actorId: req.doctor?.doctor_id ?? null,
          actorRole: req.doctor?.role || "reception",
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow journey visit type");
    }
  },
);

router.put(
  "/giniflow/journey/:visitId/consult-choice",
  journeyEditGate,
  validate(giniflowConsultChoiceSchema),
  async (req, res) => {
    try {
      res.json(
        await changeConsultChoice(req.params.visitId, {
          choice: req.body.choice,
          actorId: req.doctor?.doctor_id ?? null,
          actorRole: req.doctor?.role || "reception",
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow journey consultation type");
    }
  },
);

// ── Lab ─────────────────────────────────────────────────────────────────────
const labGate = requireCapability(CAP.GINIFLOW_STATION_LAB);

// Which lab room this request is working in (35-LAB-TWO-ROOM-SPLIT-PLAN.md §3.5).
//
// Derived from the ROLE, never taken on trust from the request. Reading it off
// the body would make the room split advisory: a collection technician could
// omit `room`, fall through to the combined view and mark a tube "processing"
// from the wrong bench — which is the floor losing track of where a sample
// physically is, the exact thing the split exists to prevent.
//
// Somebody who holds both rooms (admin, coordinator) may name one to narrow the
// screen, or name none and work the whole day as before.
const attachLabRoom = (asked) => (req, res, next) => {
  const role = req.doctor?.role;
  const can = {
    collection: hasCapability(role, CAP.GINIFLOW_STATION_LAB_COLLECT),
    processing: hasCapability(role, CAP.GINIFLOW_STATION_LAB_PROCESS),
  };
  const wanted = asked(req) ?? null;
  if (wanted && !can[wanted]) {
    return res.status(403).json({ error: `Insufficient permissions for the ${wanted} lab room` });
  }
  req.labRoom =
    can.collection && can.processing
      ? wanted
      : can.collection
        ? "collection"
        : can.processing
          ? "processing"
          : wanted;
  next();
};

// Recording a result — typed values or an attached file — is the analyzer
// bench's work, so it takes that room's capability rather than the umbrella one.
// The screens already hide these controls outside Lab 2, but this codebase's own
// rule applies: hiding is not enforcing. Without this a collection technician
// could POST results or a report straight to the API and the room split would be
// a matter of which buttons they happened to be shown.
const benchGate = requireCapability(CAP.GINIFLOW_STATION_LAB_PROCESS);

const labQueryRoom = attachLabRoom((req) => req.query.room);

const labBodyRoom = attachLabRoom((req) => req.body?.room);

// Typing the values in, rather than scanning them (32-LAB-TYPED-RESULTS-PLAN.md).
// The rows land in lab_results, so every screen that already shows labs shows
// these too — reading them needs no endpoint of its own.
// Typed values belong to whoever ran the test — the analyzer bench for a lab
// order, the machine room for a machine one. Gated on holding either, and then
// checked against the ORDER, so neither room can write results for the other's
// work (see assertOwnsOrder).
const RESULTS_CAPS = [
  CAP.GINIFLOW_STATION_LAB_PROCESS,
  CAP.GINIFLOW_STATION_MACHINE,
  CAP.GINIFLOW_STATION_ECHO,
  CAP.GINIFLOW_STATION_XRAY,
];
const resultsGate = requireCapability(RESULTS_CAPS);
const orderReportGate = requireCapability([...RESULTS_CAPS, CAP.GINIFLOW_STATION_LAB_COLLECT]);
const testNamesGate = requireCapability([
  CAP.GINIFLOW_STATION_LAB,
  CAP.GINIFLOW_STATION_MACHINE,
  CAP.GINIFLOW_STATION_ECHO,
  CAP.GINIFLOW_STATION_XRAY,
]);
const MACHINE_STATION_CAPS = {
  machine_room: CAP.GINIFLOW_STATION_MACHINE,
  echo: CAP.GINIFLOW_STATION_ECHO,
  xray: CAP.GINIFLOW_STATION_XRAY,
};
const assertOwnsMachineOrder = async (doctor, orderId) => {
  for (const [station, cap] of Object.entries(MACHINE_STATION_CAPS)) {
    if (!hasCapability(doctor, cap)) continue;
    try {
      return await assertOrderInStation(orderId, station);
    } catch (e) {
      if (e.status !== 403) throw e;
    }
  }
  throw Object.assign(new Error("That test belongs to another station"), { status: 403 });
};

// Which room an order belongs to, and whether this caller runs it. Hiding the
// form is not the rule; this is.
const assertOwnsOrder = async (req, orderId) => {
  const { rows } = await pool.query(`SELECT kind FROM giniflow_lab_orders WHERE id = $1`, [
    orderId,
  ]);
  if (!rows.length) return;
  if (rows[0].kind === "machine") return assertOwnsMachineOrder(req.doctor, orderId);
  if (!hasCapability(req.doctor, CAP.GINIFLOW_STATION_LAB_PROCESS)) {
    throw Object.assign(new Error("That is a lab order — the analyzer bench records its values"), {
      status: 403,
    });
  }
};

router.get("/giniflow/lab/:orderId/results", resultsGate, async (req, res) => {
  try {
    await assertOwnsOrder(req, req.params.orderId);
    res.json(
      await resultsForm(
        { orderId: req.params.orderId },
        { withDrafts: hasCapability(req.doctor, CAP.GINIFLOW_STATION_LAB_PROCESS) },
      ),
    );
  } catch (e) {
    handleError(res, e, "Gini Flow lab results");
  }
});

// The same two endpoints for a case the hospital raised on HealthRay — which is
// every lab at this hospital. Three segments deep, so it cannot be swallowed by
// the `/giniflow/lab/:orderId/results` pattern above.
router.get("/giniflow/lab/case/:caseNo/results", labGate, async (req, res) => {
  try {
    res.json(
      await resultsForm(
        { caseNo: req.params.caseNo },
        { withDrafts: hasCapability(req.doctor, CAP.GINIFLOW_STATION_LAB_PROCESS) },
      ),
    );
  } catch (e) {
    handleError(res, e, "Gini Flow lab case results");
  }
});

router.post(
  "/giniflow/lab/case/:caseNo/results",
  benchGate,
  validate(giniflowLabResultsSchema),
  async (req, res) => {
    try {
      res.json(
        await saveLabDraft(
          { caseNo: req.params.caseNo },
          { ...req.body, actorId: req.doctor?.doctor_id ?? null },
        ),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow save lab case results");
    }
  },
);

const sendReportPdf = (context, make) => async (req, res) => {
  try {
    const { pdf, filename } = await make(req);
    res.set("Content-Type", "application/pdf");
    res.set("Content-Disposition", `inline; filename="${filename}"`);
    res.set("Content-Length", String(pdf.length));
    res.set("Cache-Control", "no-store");
    res.send(pdf);
  } catch (e) {
    handleError(res, e, context);
  }
};

router.get(
  "/giniflow/lab/case/:caseNo/results/report.pdf",
  labGate,
  sendReportPdf("Gini Flow lab case report", (req) => typedCaseReport(req.params.caseNo)),
);

const collectsWithoutBench = (doctor) =>
  hasCapability(doctor, CAP.GINIFLOW_STATION_LAB_COLLECT) &&
  !hasCapability(doctor, CAP.GINIFLOW_STATION_LAB_PROCESS);

router.get(
  "/giniflow/lab/:orderId/results/report.pdf",
  orderReportGate,
  sendReportPdf("Gini Flow lab order report", async (req) => {
    if (collectsWithoutBench(req.doctor) && !(await isMachineOrder(req.params.orderId)))
      return finishedOrderReport(req.params.orderId);
    await assertOwnsOrder(req, req.params.orderId);
    return typedOrderReport(req.params.orderId);
  }),
);

const verifyGate = requireCapability(CAP.LAB_REPORT_VERIFY);
const reviewGate = requireCapability(CAP.LAB_ANALYZER_REVIEW);

for (const [path, targetOf] of [
  ["/giniflow/lab/case/:caseNo/results", (req) => ({ caseNo: req.params.caseNo })],
  ["/giniflow/lab/:orderId/results", (req) => ({ orderId: req.params.orderId })],
]) {
  router.post(
    `${path}/print.pdf`,
    benchGate,
    validate(labPrintSchema),
    sendReportPdf("Print lab report", async (req) => {
      const { orderId, caseNo } = targetOf(req);
      const options = { ...req.body, printedBy: req.doctor?.doctor_name ?? null };
      if (caseNo) return typedCaseReport(caseNo, options);
      await assertOwnsOrder(req, orderId);
      return typedOrderReport(orderId, options);
    }),
  );
  router.post(`${path}/print-copy`, benchGate, validate(labPrintCopySchema), async (req, res) => {
    try {
      const target = targetOf(req);
      if (target.orderId) await assertOwnsOrder(req, target.orderId);
      res.status(201).json(
        await savePrintCopy(target, {
          ...req.body,
          printedBy: req.doctor?.doctor_name ?? null,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      handleError(res, e, "Save lab report copy");
    }
  });
  router.post(
    `${path}/approve`,
    benchGate,
    reviewGate,
    verifyGate,
    validate(labApproveSchema),
    async (req, res) => {
      try {
        const target = targetOf(req);
        if (target.orderId) await assertOwnsOrder(req, target.orderId);
        res.json(
          await approveLabResults(target, {
            ...req.body,
            actorId: req.doctor?.doctor_id ?? null,
            actorRole: req.doctor?.role || "lab",
            printedBy: req.doctor?.doctor_name ?? null,
          }),
        );
      } catch (e) {
        handleError(res, e, "Approve lab results");
      }
    },
  );
  router.post(`${path}/issue`, verifyGate, validate(labReportIssueSchema), async (req, res) => {
    try {
      const target = targetOf(req);
      const actorId = req.doctor?.doctor_id ?? null;
      const printedBy = req.doctor?.doctor_name ?? null;
      const { fingerprint, saveFile } = req.body;
      const issued = await issueLabReport(target, { fingerprint, actorId });
      const filed = saveFile ? await saveCompleteReport(target, { actorId, printedBy }) : {};
      res.json({ ...issued, ...filed });
    } catch (e) {
      handleError(res, e, "Verify lab report");
    }
  });
  router.post(
    `${path}/remove-pdf`,
    verifyGate,
    validate(labReportPdfRemoveSchema),
    async (req, res) => {
      try {
        const target = targetOf(req);
        if (target.orderId) await assertOwnsOrder(req, target.orderId);
        res.json(
          await removeReportPdfs(target, {
            ...req.body,
            actorId: req.doctor?.doctor_id ?? null,
          }),
        );
      } catch (e) {
        handleError(res, e, "Remove lab report PDF");
      }
    },
  );
  router.post(`${path}/stop-qr`, verifyGate, validate(labReportQrStopSchema), async (req, res) => {
    try {
      const actorId = req.doctor?.doctor_id ?? null;
      const { reason, renew } = req.body;
      const target = targetOf(req);
      if (!renew) {
        res.json(await stopLabReportQr(target, { reason, actorId }));
        return;
      }
      const printedBy = req.doctor?.doctor_name ?? null;
      const renewed = await renewLabReportQr(target, { reason, actorId });
      res.json({ ...renewed, ...(await saveCompleteReport(target, { actorId, printedBy })) });
    } catch (e) {
      handleError(res, e, "Stop lab report QR");
    }
  });
}

router.get("/giniflow/lab/test-names", testNamesGate, async (req, res) => {
  try {
    res.json(await searchTestNames(req.query.q));
  } catch (e) {
    handleError(res, e, "Gini Flow lab test search");
  }
});

router.post(
  "/giniflow/lab/:orderId/results",
  resultsGate,
  validate(giniflowLabResultsSchema),
  async (req, res) => {
    try {
      await assertOwnsOrder(req, req.params.orderId);
      if (!(await isMachineOrder(req.params.orderId))) {
        res.json(
          await saveLabDraft(
            { orderId: req.params.orderId },
            { ...req.body, actorId: req.doctor?.doctor_id ?? null },
          ),
        );
        return;
      }
      res.json(
        await saveResults(req.params.orderId, {
          rows: req.body.rows,
          cleared: req.body.cleared,
          clearedIds: req.body.clearedIds,
          panelName: req.body.panelName,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow save lab results");
    }
  },
);

router.post("/giniflow/lab/case/:caseNo/complete", benchGate, async (req, res) => {
  try {
    res.json(
      await finishCaseWithoutRest(req.params.caseNo, {
        actorId: req.doctor?.doctor_id ?? null,
        actorRole: req.doctor?.role || "lab",
      }),
    );
  } catch (e) {
    handleError(res, e, "Gini Flow complete lab case");
  }
});

router.post("/giniflow/lab/:orderId/complete", benchGate, async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.orderId))
      return res.status(400).json({ error: "Invalid order id" });
    await assertOwnsOrder(req, req.params.orderId);
    res.json(
      await finishOrderWithoutRest(req.params.orderId, { actorId: req.doctor?.doctor_id ?? null }),
    );
  } catch (e) {
    handleError(res, e, "Gini Flow complete lab order");
  }
});

router.get("/giniflow/stations/lab/outside-pending/count", labGate, async (req, res) => {
  try {
    res.json(await countOutsidePending());
  } catch (e) {
    handleError(res, e, "Gini Flow outside reports pending count");
  }
});

router.get(
  "/giniflow/stations/lab/outside-pending",
  labGate,
  validateQuery(giniflowOutsidePendingQuerySchema),
  async (req, res) => {
    try {
      res.json(await listOutsidePending(req.query));
    } catch (e) {
      handleError(res, e, "Gini Flow outside reports pending");
    }
  },
);

router.post(
  "/giniflow/stations/lab/outside-pending/remove",
  requireCapability(CAP.GINIFLOW_OUTSIDE_REMOVE),
  validate(giniflowOutsideRemoveSchema),
  async (req, res) => {
    try {
      res.json(
        await removeOutsideEntry({
          kind: req.body.kind,
          ref: req.body.ref,
          reason: req.body.reason,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow outside report delete");
    }
  },
);

router.post(
  "/giniflow/stations/lab/route",
  requireCapability(CAP.GINIFLOW_LAB_ROUTE_SWITCH),
  validate(giniflowLabRouteSchema),
  async (req, res) => {
    try {
      res.json(await switchLabRoute({ ...req.body, actorId: req.doctor?.doctor_id ?? null }));
    } catch (e) {
      handleError(res, e, "Gini Flow lab route switch");
    }
  },
);

router.post(
  "/giniflow/stations/lab/:orderId/split",
  labGate,
  validate(giniflowLabSplitSchema),
  labBodyRoom,
  async (req, res) => {
    try {
      if (!UUID_RE.test(req.params.orderId))
        return res.status(400).json({ error: "Invalid order id" });
      res.json(
        await splitLabOrder(req.params.orderId, {
          testIds: req.body.testIds,
          room: req.labRoom,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow lab split");
    }
  },
);

router.post(
  "/giniflow/stations/lab/:orderId/outside-sent",
  labGate,
  labBodyRoom,
  async (req, res) => {
    try {
      if (!UUID_RE.test(req.params.orderId))
        return res.status(400).json({ error: "Invalid order id" });
      res.json(
        await markTestsSentOutside(req.params.orderId, {
          room: req.labRoom,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow tests sent outside");
    }
  },
);

const reportSidesAllowed = (doctor) => ({
  [LAB_SIDE.OUTSIDE]: hasCapability(doctor, CAP.GINIFLOW_STATION_LAB),
  [LAB_SIDE.INHOUSE]: hasCapability(doctor, CAP.GINIFLOW_STATION_LAB_PROCESS),
});

const attachmentTarget = (req, res, next) => {
  const target = giniflowLabTargetSchema.safeParse(req.params);
  if (!target.success) return res.status(400).json({ error: "Invalid lab order or case" });
  req.labTarget = {
    kind: target.data.kind,
    ref: target.data.ref,
    can: reportSidesAllowed(req.doctor),
  };
  next();
};

const ATTACHMENTS = "/giniflow/stations/lab/attachments/:kind/:ref";

router.get(ATTACHMENTS, labGate, attachmentTarget, async (req, res) => {
  try {
    res.json(await listAttachments(req.labTarget));
  } catch (e) {
    handleError(res, e, "Gini Flow lab reports");
  }
});

router.post(
  ATTACHMENTS,
  labGate,
  attachmentTarget,
  validate(giniflowLabAttachmentSchema),
  async (req, res) => {
    try {
      res.json(
        await addAttachment({
          ...req.labTarget,
          ...req.body,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow lab report add");
    }
  },
);

router.put(
  `${ATTACHMENTS}/:docId`,
  labGate,
  attachmentTarget,
  validate(giniflowLabAttachmentReplaceSchema),
  async (req, res) => {
    try {
      res.json(
        await replaceAttachment({
          ...req.labTarget,
          ...req.body,
          docId: Number(req.params.docId),
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow lab report replace");
    }
  },
);

router.delete(
  `${ATTACHMENTS}/:docId`,
  labGate,
  attachmentTarget,
  validate(giniflowLabAttachmentRemoveSchema),
  async (req, res) => {
    try {
      res.json(
        await removeAttachment({
          ...req.labTarget,
          docId: Number(req.params.docId),
          reason: req.body.reason,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow lab report delete");
    }
  },
);

const homeReportGate = requireCapability([CAP.GINIFLOW_STATION_LAB_COLLECT, CAP.OPD_SUMMARY]);

const homePlanGate = requireCapability(CAP.GINIFLOW_STATION_LAB_COLLECT);

router.get(
  "/giniflow/stations/lab/home-plan",
  homePlanGate,
  validateQuery(homePlanQuerySchema),
  async (req, res) => {
    try {
      res.json(await listHomePlan(req.query));
    } catch (e) {
      handleError(res, e, "Home collection plan");
    }
  },
);

router.patch(
  "/giniflow/stations/lab/home-plan/:id",
  homePlanGate,
  validate(homePlanPatchSchema),
  async (req, res, next) => {
    try {
      await assertHomeBooking(req.params.id);
      next();
    } catch (e) {
      handleError(res, e, "Home collection plan update");
    }
  },
  patchGhmAppointment,
);

const homePlanAction = (schema, label, run) => [
  homePlanGate,
  validate(schema),
  async (req, res) => {
    try {
      res.json(await run(req));
    } catch (e) {
      handleError(res, e, label);
    }
  },
];

router.put(
  "/giniflow/stations/lab/home-plan/:id/collection-date",
  ...homePlanAction(homePlanDateSchema, "Home collection date", async (req) => {
    const actor = actorOf(req);
    const saved = await setCollectionDate(req.params.id, req.body.date, actor);
    if (saved.changed) {
      await signalGhm({
        kind: "home_collection_date",
        appointmentId: req.params.id,
        actorId: actor.id,
      });
    }
    return saved;
  }),
);

router.put(
  "/giniflow/stations/lab/home-plan/:id/refusal",
  ...homePlanAction(homePlanRefusalSchema, "Home collection refusal", (req) =>
    setRefusal(req.params.id, req.body, actorOf(req)),
  ),
);

router.put(
  "/giniflow/stations/lab/home-plan/:id/collected",
  ...homePlanAction(homePlanCollectedSchema, "Home sample collected", (req) =>
    markCollected(req.params.id, req.body, actorOf(req)),
  ),
);

router.post(
  "/giniflow/stations/lab/home-plan/:id/visit",
  requireCapability(CAP.BILLING_DESK),
  ...homePlanAction(homePlanVisitSchema, "Home collection bill visit", (req) =>
    openHomeVisit(req.params.id, req.body.date, actorOf(req)),
  ),
);

router.get(
  "/giniflow/stations/lab/home-plan/:id/history",
  requireCapability(CAP.ADMIN),
  async (req, res) => {
    try {
      res.json(await homePlanHistory(req.params.id));
    } catch (e) {
      handleError(res, e, "Home collection history");
    }
  },
);

router.get(
  "/giniflow/stations/lab/home-collections",
  homeReportGate,
  validateQuery(homeCollectionsQuerySchema),
  async (req, res) => {
    try {
      res.json(await listHomeCollections(req.query));
    } catch (e) {
      handleError(res, e, "Gini Flow home collections");
    }
  },
);

router.get(
  "/giniflow/stations/lab/home-collections/export.xlsx",
  homeReportGate,
  validateQuery(homeCollectionsQuerySchema),
  async (req, res) => {
    try {
      const { buffer, fileName } = await homeCollectionsWorkbook(req.query);
      sendXlsx(res, buffer, fileName);
    } catch (e) {
      handleError(res, e, "Gini Flow home collections export");
    }
  },
);

router.get(
  "/giniflow/stations/lab/queue",
  labGate,
  validateQuery(giniflowStationQuerySchema),
  labQueryRoom,
  async (req, res) => {
    try {
      const date = await resolveDate(req.query.date);
      const readQueue = () =>
        getLabQueue(date, req.query.q ?? null, undefined, { room: req.labRoom });
      let data = await readQueue();
      if (date === istToday() && (await sendPaidTestsToLab(data.awaiting, { role: "system" })))
        data = await readQueue();
      let testCounts = null;
      if (req.labRoom !== LAB_ROOMS.COLLECTION) {
        try {
          await withResultProgress(data);
          testCounts = labQueueTestCounts(data);
        } catch (e) {
          console.error("Gini Flow lab result progress error:", e.message);
        }
      }
      const shown = narrowLabQueue(data, req.query.group ?? "all");
      res.json({ date, ...shown, testCounts, serverTime: new Date().toISOString() });
    } catch (e) {
      handleError(res, e, "Gini Flow lab queue");
    }
  },
);

router.get(
  "/giniflow/stations/lab/history/search",
  benchGate,
  validateQuery(labPatientSearchSchema),
  async (req, res) => {
    try {
      res.json(await searchLabPatients(req.query.q));
    } catch (e) {
      handleError(res, e, "Gini Flow lab patient search");
    }
  },
);

const patientHistoryRoute = (read, label) => async (req, res) => {
  try {
    if (!/^\d{1,9}$/.test(req.params.patientId))
      return res.status(400).json({ error: "Invalid patient id" });
    res.json(await read(Number(req.params.patientId)));
  } catch (e) {
    handleError(res, e, label);
  }
};

router.get(
  "/giniflow/stations/lab/history/patient/:patientId",
  benchGate,
  patientHistoryRoute(labHistory, "Gini Flow lab patient history"),
);

router.get(
  "/giniflow/stations/lab/history/patient/:patientId/readings",
  benchGate,
  patientHistoryRoute(labReadings, "Gini Flow lab patient readings"),
);

mountCancelledTestRoutes(router, { prefix: "lab", gate: labGate, station: "lab" });

router.post(
  "/giniflow/stations/lab/case/cancel-test",
  labGate,
  cancelGate,
  validate(giniflowLabCaseCancelSchema),
  labBodyRoom,
  cancelRoute("Gini Flow cancel HealthRay lab case", (req) => ({
    caseNos: req.body.caseNos,
    patientId: req.body.patientId,
    date: req.body.date,
    testName: req.body.testName,
  })),
);

router.post(
  "/giniflow/stations/lab/:orderId/cancel-test",
  labGate,
  cancelGate,
  validate(giniflowLabTestCancelSchema),
  labBodyRoom,
  cancelRoute(
    "Gini Flow cancel lab test",
    (req) => ({ orderId: req.params.orderId, testId: req.body.testId, caseNos: req.body.caseNos }),
    { expectKind: "lab" },
  ),
);

// Literal path BEFORE the parameterised ones on this prefix — `/lab/:orderId/...`
// would otherwise swallow it, which is the bug this file already warns about.
const reportUpload =
  (upload, label, param = "orderId") =>
  async (req, res) => {
    try {
      res.json(
        await upload(req.params[param], {
          base64: req.body.base64,
          fileName: req.body.fileName,
          mediaType: req.body.mediaType,
          actorId: req.doctor?.doctor_id ?? null,
          confirmAdditional: req.body.confirmAdditional === true,
          ...(req.body.replace === true ? { replace: true } : {}),
        }),
      );
    } catch (e) {
      if (e.needsConfirmation) {
        return res.status(409).json({
          error: e.message,
          needsConfirmation: e.needsConfirmation,
          existingUploadedAt: e.existingUploadedAt ?? null,
        });
      }
      handleError(res, e, label);
    }
  };

router.post(
  "/giniflow/stations/lab/case/:caseNo/sent-outside",
  labGate,
  labBodyRoom,
  async (req, res) => {
    try {
      res.json(
        await markCaseSentOutside(req.params.caseNo, {
          room: req.labRoom,
          actorId: req.doctor?.doctor_id ?? null,
          thenBreak: req.body?.thenBreak === true,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow lab case sent outside");
    }
  },
);

router.post(
  "/giniflow/stations/lab/case/:caseNo/outside-report",
  labGate,
  validate(giniflowReportSchema),
  reportUpload(uploadOutsideCaseReport, "Gini Flow outside lab case report", "caseNo"),
);

router.post(
  "/giniflow/stations/lab/case/:caseNo/action",
  labGate,
  validate(giniflowLabCaseActionSchema),
  labBodyRoom,
  async (req, res) => {
    try {
      if (req.body.site === "home") {
        if (req.body.action !== "sample_taken" || req.body.undo === true) {
          return res
            .status(400)
            .json({ error: "Only the sample collection step can be marked as done at home" });
        }
        return res.json(
          await collectAtHome(
            { caseNo: req.params.caseNo },
            {
              collectedAt: req.body.collectedAt ?? null,
              alsoOthers: req.body.alsoOthers === true,
              actorId: req.doctor?.doctor_id ?? null,
              room: req.labRoom,
            },
          ),
        );
      }
      res.json(
        await markLabCaseAction(req.params.caseNo, {
          site: req.body.site ?? null,
          action: req.body.action,
          note: req.body.note ?? null,
          undo: req.body.undo === true,
          thenBreak: req.body.thenBreak === true,
          room: req.labRoom,
          actorId: req.doctor?.doctor_id ?? null,
          actorRole: req.doctor?.role || "lab",
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow lab case action");
    }
  },
);

// Attaching a report to a HealthRay-run case. Admin-gated rather than lab-gated:
// the sync normally fetches the file, so a human doing it by hand is an override
// of the automatic path, not part of the technician's routine.
router.post(
  "/giniflow/stations/lab/case/:caseNo/report",
  benchGate,
  validate(giniflowReportSchema),
  async (req, res) => {
    try {
      res.json(
        await uploadLabCaseReport(req.params.caseNo, {
          base64: req.body.base64,
          fileName: req.body.fileName,
          mediaType: req.body.mediaType || "application/pdf",
          actorId: req.doctor?.doctor_id ?? null,
          confirmAdditional: req.body.confirmAdditional === true,
        }),
      );
    } catch (e) {
      if (e.needsConfirmation) {
        return res.status(409).json({
          error: e.message,
          needsConfirmation: e.needsConfirmation,
          existingSource: e.existingSource ?? null,
        });
      }
      handleError(res, e, "Gini Flow lab case report");
    }
  },
);

// Taking a wrongly-attached report back off a case, while the case is still
// open. Bench-gated like every other act on a result, and admin-gated like the
// upload it undoes.
router.delete("/giniflow/stations/lab/case/:caseNo/report", benchGate, async (req, res) => {
  try {
    res.json(await removeCaseReportAndReopen(req.params.caseNo));
  } catch (e) {
    handleError(res, e, "Gini Flow lab case report delete");
  }
});

router.post(
  "/giniflow/stations/lab/:orderId/cancel-start",
  labGate,
  validate(giniflowStartCancelSchema),
  labBodyRoom,
  async (req, res) => {
    try {
      res.json(
        await cancelDrawing(req.params.orderId, {
          actorId: req.doctor?.doctor_id ?? null,
          reason: req.body.reason ?? null,
          room: req.labRoom,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow lab cancel start");
    }
  },
);

router.post(
  "/giniflow/stations/release/:visitId",
  requireCapability(CAP.GINIFLOW_MANAGE_QUEUE),
  validate(giniflowStationReleaseSchema),
  async (req, res) => {
    try {
      res.json(
        await releaseVisit(req.params.visitId, {
          actorId: req.doctor?.doctor_id ?? null,
          reason: req.body.reason,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow station release");
    }
  },
);

router.post(
  "/giniflow/stations/lab/:orderId/advance",
  labGate,
  validate(giniflowSampleSchema),
  labBodyRoom,
  async (req, res) => {
    try {
      if (req.body.site === "home") {
        if (req.body.to !== "sample_collected") {
          return res
            .status(400)
            .json({ error: "Only the sample collection step can be marked as done at home" });
        }
        return res.json(
          await collectAtHome(
            { orderId: req.params.orderId },
            {
              collectedAt: req.body.collectedAt ?? null,
              alsoOthers: req.body.alsoOthers === true,
              actorId: req.doctor?.doctor_id ?? null,
              room: req.labRoom,
            },
          ),
        );
      }
      res.json(
        await advanceSample(req.params.orderId, {
          site: req.body.site ?? null,
          to: req.body.to,
          room: req.labRoom,
          reportUrl: req.body.reportUrl ?? null,
          thenBreak: req.body.thenBreak === true,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow lab advance");
    }
  },
);

// Uploading the report is what notifies the MO, so it is one call: store the
// file, then advance. A file in storage with the order still "results ready"
// would be a report nobody is told about.

router.post(
  "/giniflow/stations/lab/:orderId/report",
  benchGate,
  validate(giniflowReportSchema),
  reportUpload(uploadReport, "Gini Flow lab report upload"),
);

router.delete("/giniflow/stations/lab/:orderId/report", benchGate, async (req, res) => {
  try {
    res.json(
      await removeReportAndReopen(req.params.orderId, { actorId: req.doctor?.doctor_id ?? null }),
    );
  } catch (e) {
    handleError(res, e, "Gini Flow lab report delete");
  }
});

router.post(
  "/giniflow/stations/lab/:orderId/outside-report",
  labGate,
  validate(giniflowReportSchema),
  reportUpload(uploadOutsideReport, "Gini Flow outside lab report upload"),
);

// The uploaded report, inline.
//
// Proxied, never redirected: `patient-files` is a PRIVATE bucket, so the public
// URL Supabase composes 404s with "Bucket not found" — which is exactly what
// "View uploaded report" used to do. The bucket cannot be made public; it holds
// every patient's prescriptions and lab reports.
//
// Readable by anyone who can see the patient's labs, not just the lab: the MO
// and the consultant are the whole reason the upload notifies anybody.
router.get(
  "/giniflow/stations/lab/:orderId/report.file",
  requireCapability(CAP.GINIFLOW_VIEW),
  async (req, res) => {
    try {
      const { bytes, contentType, fileName } = await fetchStoredReport(req.params.orderId);
      res.setHeader("Content-Type", contentType);
      res.setHeader("Content-Disposition", `inline; filename="${fileName}"`);
      res.send(bytes);
    } catch (e) {
      handleError(res, e, "Gini Flow lab report");
    }
  },
);

// ── MO / SD ─────────────────────────────────────────────────────────────────
const moGate = requireCapability(CAP.GINIFLOW_STATION_MO);

// ── The MO pre-drafts ───────────────────────────────────────────────────────
// The same draft, the same service — but reached through the MO's own gate, so
// "this is a proposal" is a property of which station wrote it rather than a
// flag the browser sends. A consultant's row and an MO's row must not be
// distinguishable only by something the client can set.
// ── Machine room, and Echo's own station ───────────────────────────────────
// ABI, VPT, Fundus, TMT, ECG (36-MACHINE-TEST-STATION-PLAN.md). Its own gate:
// nothing is drawn here, and the person who runs the machines is not one of the
// lab's two benches.
//
// Echo (45-ECHO-STATION-PLAN.md) is the same engine, scoped to one machine and
// gated by its own capability, so an echo_tech never sees or touches the other
// five and a machine_tech never sees or touches Echo — mounted twice rather
// than duplicated, since the two stations differ only in which capability
// guards them and which machines `station` scopes them to.
const machineGate = requireCapability(CAP.GINIFLOW_STATION_MACHINE);
const echoGate = requireCapability(CAP.GINIFLOW_STATION_ECHO);
const xrayGate = requireCapability(CAP.GINIFLOW_STATION_XRAY);

const STATION_LABEL = { machine: "machine room", echo: "echo", xray: "X-ray" };
const REPORT_LABEL = { machine: "Machine Room", echo: "Echo Station", xray: "X-Ray Station" };

function mountCancelledTestRoutes(router, { prefix, gate, station }) {
  router.get(`/giniflow/stations/${prefix}/cancelled`, gate, async (req, res) => {
    try {
      res.json({ cancelled: await listCancelled(station) });
    } catch (e) {
      handleError(res, e, `Gini Flow ${prefix} cancelled tests`);
    }
  });

  router.post(
    `/giniflow/stations/${prefix}/cancelled/:orderId/restore`,
    gate,
    cancelGate,
    validate(giniflowTestRestoreSchema),
    async (req, res) => {
      try {
        res.json(
          await restoreTest({
            orderId: req.params.orderId,
            station,
            actorId: req.doctor?.doctor_id ?? null,
            actorRole: req.doctor?.role || null,
          }),
        );
      } catch (e) {
        handleError(res, e, `Gini Flow ${prefix} restore test`);
      }
    },
  );
}

function mountMachineStationRoutes(
  router,
  { prefix, gate, station, reportRemoveCap, extraReports = false },
) {
  mountCancelledTestRoutes(router, { prefix, gate, station });
  router.get(
    `/giniflow/stations/${prefix}/queue`,
    gate,
    validateQuery(giniflowMachineQuerySchema),
    async (req, res) => {
      try {
        const date = await resolveDate(req.query.date);
        // Every filter is applied in the service, against the whole day, so the
        // screen never receives rows it is going to throw away.
        const data = await getMachineQueue(date, req.query.q ?? null, undefined, {
          machine: req.query.machine ?? null,
          group: req.query.group ?? "all",
          station,
        });
        res.json({ date, ...data, serverTime: new Date().toISOString() });
      } catch (e) {
        handleError(res, e, `Gini Flow ${prefix} queue`);
      }
    },
  );

  // The tests that happened without ever touching this screen — a report on the
  // chart with no order behind it. Read-only: there is nothing to record after
  // the fact that would be true.
  router.get(
    `/giniflow/stations/${prefix}/reconciliation`,
    gate,
    validateQuery(giniflowDateQuerySchema),
    async (req, res) => {
      try {
        const date = await resolveDate(req.query.date);
        res.json({ date, rows: await getMachineReconciliation(date, undefined, station) });
      } catch (e) {
        handleError(res, e, `Gini Flow ${prefix} reconciliation`);
      }
    },
  );

  router.get(
    `/giniflow/stations/${prefix}/report`,
    gate,
    validateQuery(machineReportQuerySchema),
    async (req, res) => {
      try {
        res.json(await getMachineReport(req.query, station));
      } catch (e) {
        handleError(res, e, `Gini Flow ${prefix} tests report`);
      }
    },
  );

  router.get(
    `/giniflow/stations/${prefix}/report/export.xlsx`,
    gate,
    validateQuery(machineReportQuerySchema),
    async (req, res) => {
      try {
        const { buffer, fileName } = await machineReportWorkbook(req.query, station, {
          label: REPORT_LABEL[prefix],
          prefix,
        });
        sendXlsx(res, buffer, fileName);
      } catch (e) {
        handleError(res, e, `Gini Flow ${prefix} tests report export`);
      }
    },
  );

  // Who is on the floor and could be walked to a machine, and raising the test
  // for them. Both behind the station's own capability.
  router.get(
    `/giniflow/stations/${prefix}/candidates`,
    gate,
    validateQuery(giniflowStationQuerySchema),
    async (req, res) => {
      try {
        const date = await resolveDate(req.query.date);
        res.json({ date, rows: await machineCandidates(date, req.query.q ?? null) });
      } catch (e) {
        handleError(res, e, `Gini Flow ${prefix} candidates`);
      }
    },
  );

  router.post(
    `/giniflow/stations/${prefix}/add`,
    gate,
    validate(giniflowMachineAddSchema),
    async (req, res) => {
      try {
        res.json(
          await addMachineTest(req.body.visitId, {
            machineId: req.body.machine,
            actorId: req.doctor?.doctor_id ?? null,
            station,
          }),
        );
      } catch (e) {
        handleError(res, e, `Gini Flow add ${prefix} test`);
      }
    },
  );

  router.post(
    `/giniflow/stations/${prefix}/:orderId/cancel-test`,
    gate,
    cancelGate,
    validate(giniflowTestCancelSchema),
    cancelRoute(`Gini Flow ${prefix} cancel test`, (req) => ({ orderId: req.params.orderId }), {
      expectKind: "machine",
      stationLabel: STATION_LABEL[prefix],
      before: (req) => assertOrderInStation(req.params.orderId, station),
    }),
  );

  router.post(
    `/giniflow/stations/${prefix}/:orderId/cancel-start`,
    gate,
    validate(giniflowStartCancelSchema),
    async (req, res) => {
      try {
        res.json(
          await cancelMachineStart(req.params.orderId, {
            actorId: req.doctor?.doctor_id ?? null,
            reason: req.body.reason ?? null,
            station,
          }),
        );
      } catch (e) {
        handleError(res, e, `Gini Flow ${prefix} cancel start`);
      }
    },
  );

  router.post(
    `/giniflow/stations/${prefix}/:orderId/advance`,
    gate,
    validate(giniflowMachineAdvanceSchema),
    async (req, res) => {
      try {
        res.json(
          await advanceMachineTest(req.params.orderId, {
            to: req.body.to,
            reportUrl: req.body.reportUrl ?? null,
            actorId: req.doctor?.doctor_id ?? null,
            station,
          }),
        );
      } catch (e) {
        handleError(res, e, `Gini Flow ${prefix} advance`);
      }
    },
  );

  // Uploading is one call — the file is stored and the test closed together —
  // the same shape the lab's order upload has, and for the same reason: a file
  // in storage with the test still open is a report nobody is told about.
  // `uploadReport` is shared with the lab and cannot itself take a `station`,
  // so the guard runs here first.
  router.post(
    `/giniflow/stations/${prefix}/:orderId/report`,
    gate,
    validate(giniflowReportSchema),
    async (req, res) => {
      try {
        await assertOrderInStation(req.params.orderId, station);
        res.json(
          await uploadReport(req.params.orderId, {
            base64: req.body.base64,
            fileName: req.body.fileName,
            mediaType: req.body.mediaType || "application/pdf",
            actorId: req.doctor?.doctor_id ?? null,
            confirmAdditional: req.body.confirmAdditional === true,
          }),
        );
      } catch (e) {
        if (e.needsConfirmation) {
          return res.status(409).json({
            error: e.message,
            needsConfirmation: e.needsConfirmation,
            existingSource: e.existingSource ?? null,
          });
        }
        handleError(res, e, `Gini Flow ${prefix} report`);
      }
    },
  );

  router.delete(
    `/giniflow/stations/${prefix}/:orderId/report`,
    requireCapability(reportRemoveCap),
    async (req, res) => {
      try {
        res.json(
          await removeMachineReport(req.params.orderId, {
            actorId: req.doctor?.doctor_id ?? null,
            station,
          }),
        );
      } catch (e) {
        handleError(res, e, `Gini Flow ${prefix} report delete`);
      }
    },
  );

  if (!extraReports) return;

  router.post(
    `/giniflow/stations/${prefix}/:orderId/reports`,
    gate,
    validate(giniflowReportSchema),
    async (req, res) => {
      try {
        await assertOrderInStation(req.params.orderId, station);
        res.json(
          await addExtraReport(req.params.orderId, {
            base64: req.body.base64,
            fileName: req.body.fileName,
            mediaType: req.body.mediaType || "application/pdf",
          }),
        );
      } catch (e) {
        handleError(res, e, `Gini Flow ${prefix} additional report`);
      }
    },
  );

  router.delete(
    `/giniflow/stations/${prefix}/:orderId/reports/:docId`,
    requireCapability(reportRemoveCap),
    async (req, res) => {
      try {
        await assertOrderInStation(req.params.orderId, station);
        res.json(await removeExtraReport(req.params.orderId, req.params.docId));
      } catch (e) {
        handleError(res, e, `Gini Flow ${prefix} additional report delete`);
      }
    },
  );
}

router.get("/giniflow/machines", machineGate, async (_req, res) => {
  try {
    res.json({ machines: machinesForStation(await getMachines(), "machine_room") });
  } catch (e) {
    handleError(res, e, "Gini Flow machines");
  }
});

// The Echo / X-Ray screens read the same machine list, narrowed to their own
// machine, so neither needs to know the others exist.
router.get("/giniflow/machines/echo", echoGate, async (_req, res) => {
  try {
    res.json({ machines: machinesForStation(await getMachines(), "echo") });
  } catch (e) {
    handleError(res, e, "Gini Flow echo machines");
  }
});

router.get("/giniflow/machines/xray", xrayGate, async (_req, res) => {
  try {
    res.json({ machines: machinesForStation(await getMachines(), "xray") });
  } catch (e) {
    handleError(res, e, "Gini Flow x-ray machines");
  }
});

mountMachineStationRoutes(router, {
  prefix: "machine",
  gate: machineGate,
  station: "machine_room",
  reportRemoveCap: CAP.GINIFLOW_MACHINE_REPORT_REMOVE,
});

mountMachineStationRoutes(router, {
  prefix: "echo",
  gate: echoGate,
  station: "echo",
  reportRemoveCap: CAP.GINIFLOW_ECHO_REPORT_REMOVE,
});

mountMachineStationRoutes(router, {
  prefix: "xray",
  gate: xrayGate,
  station: "xray",
  reportRemoveCap: CAP.GINIFLOW_XRAY_REPORT_REMOVE,
  extraReports: true,
});

router.get("/giniflow/stations/mo/:visitId/prescription", moGate, async (req, res) => {
  try {
    res.json(await getDraft(req.params.visitId));
  } catch (e) {
    handleError(res, e, "Gini Flow MO prescription");
  }
});

router.get("/giniflow/stations/mo/:visitId/finalize-check", moGate, async (req, res) => {
  try {
    res.json(await finalizeCheck(req.params.visitId));
  } catch (e) {
    handleError(res, e, "Gini Flow MO finalize check");
  }
});

router.get("/giniflow/stations/mo/:visitId/prescription-preview.pdf", moGate, async (req, res) => {
  try {
    const file = await previewRxFile(req.params.visitId);
    res.set("Content-Type", file.contentType);
    res.set("Content-Disposition", `inline; filename="${encodeURIComponent(file.fileName)}"`);
    res.set("Cache-Control", "no-store");
    res.send(file.bytes);
  } catch (e) {
    handleError(res, e, "Gini Flow MO prescription preview");
  }
});

// The MO reads the same check — they are the one assembling the list, so they
// are the one who can still fix it before the consultant sees it. Only the
// consultant may override, which is why there is no MO ack route.
router.get("/giniflow/stations/mo/:visitId/interactions", moGate, async (req, res) => {
  try {
    res.json(await checkVisit(req.params.visitId));
  } catch (e) {
    handleError(res, e, "Gini Flow MO interaction check");
  }
});

router.post(
  "/giniflow/stations/mo/:visitId/external-medicines",
  moGate,
  validate(giniflowExternalMedSchema, GINIFLOW_RX_LABELS),
  async (req, res) => {
    try {
      // The consultant's own service — one implementation of "a medicine
      // another hospital prescribed", reached from both stations.
      const draft = await getDraft(req.params.visitId);
      res.json(await addExternal(draft.patientId, req.body));
    } catch (e) {
      handleError(res, e, "Gini Flow external medicine");
    }
  },
);

router.post(
  "/giniflow/stations/mo/:visitId/prescription/items",
  moGate,
  validate(giniflowRxItemSchema, GINIFLOW_RX_LABELS),
  async (req, res) => {
    try {
      const me = req.doctor?.doctor_id ?? null;
      const editing = me != null && (await editingVisitOf(req.params.visitId)) === me;
      res.json(
        await addItem(req.params.visitId, {
          ...req.body,
          proposedBy: editing ? null : me,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow MO propose medicine");
    }
  },
);

const requireMoRxWrite = (visitOf) => async (req, res, next) => {
  if (overridesOwnership(req)) return next();
  try {
    const visitId = await visitOf(req);
    if (!visitId) return res.status(404).json({ error: "Draft row not found" });
    const me = req.doctor?.doctor_id ?? null;
    if (me != null && (await editingVisitOf(visitId)) === me) return next();
    const draft = await chiefDraftAccess(visitId, roomDoctorId(req));
    if (!draft.open)
      return res.status(403).json({
        error:
          "Press Edit medicines first — this prescription can be changed here only while you edit",
      });
    if (!hasCapability(req.doctor, CAP.GINIFLOW_STATION_DOCTOR))
      return res.status(403).json({
        error: "Only the doctor or their prescription MO can change medicines on this prescription",
      });
    if (draft.readOnly && !(req.rxMoId && !draft.twoConsults))
      return res.status(403).json({
        error: `${draft.ownerName || "Another consultant"} is assigned to this patient — you have read-only access`,
        readOnly: true,
      });
    next();
  } catch (e) {
    handleError(res, e, "Gini Flow MO prescription access");
  }
};
const requireMoRxRow = requireMoRxWrite((req) => visitOfRxItem(req.params.itemId));
const requireMoRxVisit = requireMoRxWrite((req) => req.params.visitId);

router.post(
  "/giniflow/stations/mo/:visitId/prescription/parse",
  moGate,
  validate(giniflowRxPasteSchema),
  async (req, res) => {
    try {
      res.json(await parsePaste(req.params.visitId, req.body.text));
    } catch (e) {
      doctorError(res, e, "Gini Flow MO prescription paste");
    }
  },
);

router.post(
  "/giniflow/stations/mo/prescription/items/:itemId/decide",
  moGate,
  requireMoRxRow,
  validate(giniflowRxDecisionSchema),
  async (req, res) => {
    try {
      res.json(await decideItem(req.params.itemId, req.body, req.doctor?.doctor_id ?? null));
    } catch (e) {
      doctorError(res, e, "Gini Flow MO decide proposal");
    }
  },
);

router.patch(
  "/giniflow/stations/mo/prescription/items/:itemId",
  moGate,
  requireMoRxRow,
  validate(giniflowRxItemPatchSchema, GINIFLOW_RX_LABELS),
  async (req, res) => {
    try {
      res.json(
        await updateItem(req.params.itemId, {
          ...req.body,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      doctorError(res, e, "Gini Flow MO edit medicine");
    }
  },
);

router.delete(
  "/giniflow/stations/mo/prescription/items/:itemId",
  moGate,
  requireMoRxRow,
  async (req, res) => {
    try {
      res.json(await removeItem(req.params.itemId));
    } catch (e) {
      doctorError(res, e, "Gini Flow MO remove medicine");
    }
  },
);

router.delete(
  "/giniflow/stations/mo/prescription/items/:itemId/permanent",
  moGate,
  requireMoRxRow,
  async (req, res) => {
    try {
      res.json(await deleteItemPermanently(req.params.itemId, req.doctor?.doctor_id ?? null));
    } catch (e) {
      doctorError(res, e, "Gini Flow MO delete medicine permanently");
    }
  },
);

router.post(
  "/giniflow/stations/mo/prescription/items/:itemId/pause",
  moGate,
  requireMoRxRow,
  validate(giniflowRxPauseSchema),
  async (req, res) => {
    try {
      res.json(await pauseItem(req.params.itemId, req.body));
    } catch (e) {
      doctorError(res, e, "Gini Flow MO pause medicine");
    }
  },
);

router.post(
  "/giniflow/stations/mo/prescription/items/:itemId/resume",
  moGate,
  requireMoRxRow,
  async (req, res) => {
    try {
      res.json(await resumeItem(req.params.itemId));
    } catch (e) {
      doctorError(res, e, "Gini Flow MO resume medicine");
    }
  },
);

router.post(
  "/giniflow/stations/mo/prescription/items/:itemId/stop",
  moGate,
  requireMoRxRow,
  validate(giniflowRxStopSchema),
  async (req, res) => {
    try {
      res.json(await stopItem(req.params.itemId, req.body.reason));
    } catch (e) {
      doctorError(res, e, "Gini Flow MO stop medicine");
    }
  },
);

router.post(
  "/giniflow/stations/mo/prescription/items/:itemId/move",
  moGate,
  requireMoRxRow,
  validate(giniflowRxMoveSchema),
  async (req, res) => {
    try {
      res.json(await moveRxItem(req.params.itemId, req.body));
    } catch (e) {
      doctorError(res, e, "Gini Flow MO move medicine");
    }
  },
);

router.post(
  "/giniflow/stations/mo/:visitId/prescription/order/reset",
  moGate,
  requireMoRxVisit,
  async (req, res) => {
    try {
      res.json(await resetRxOrder(req.params.visitId));
    } catch (e) {
      doctorError(res, e, "Gini Flow MO reset medicine order");
    }
  },
);

router.post("/giniflow/stations/mo/:visitId/edit", moGate, async (req, res) => {
  try {
    res.json(await openEdit(req.params.visitId, editActor(req)));
  } catch (e) {
    doctorError(res, e, "Gini Flow MO edit consultation");
  }
});

router.post("/giniflow/stations/mo/:visitId/edit/cancel", moGate, async (req, res) => {
  try {
    res.json(await cancelEdit(req.params.visitId, editActor(req)));
  } catch (e) {
    doctorError(res, e, "Gini Flow MO cancel consultation edit");
  }
});

router.post(
  "/giniflow/stations/mo/:visitId/edit/save",
  moGate,
  validate(giniflowConsultEditSaveSchema),
  async (req, res) => {
    try {
      res.json(
        await saveEdit(req.params.visitId, {
          ...editActor(req),
          reason: req.body.reason,
          requireNextVisit: true,
        }),
      );
    } catch (e) {
      doctorError(res, e, "Gini Flow MO save consultation edit");
    }
  },
);

router.put(
  "/giniflow/stations/mo/:visitId/edit/next-visit",
  moGate,
  validate(giniflowEditNextVisitSchema),
  async (req, res) => {
    try {
      res.json(await saveEditNextVisit(req.params.visitId, req.body, editActor(req)));
    } catch (e) {
      doctorError(res, e, "Gini Flow MO edit next visit");
    }
  },
);

router.get(
  "/giniflow/stations/mo/queue",
  moGate,
  validateQuery(giniflowMoQueueQuerySchema),
  async (req, res) => {
    try {
      const date = await resolveDate(req.query.date);
      const data = await getMoQueue(
        date,
        roomDoctorId(req),
        req.query.q ?? null,
        undefined,
        undefined,
        {
          rxMoId: req.rxMoId ?? null,
          chiefId: req.assistedDoctor?.chief ? req.assistedDoctor.id : null,
        },
      );
      const otherConsultants =
        req.rxMoId && req.assistedDoctor?.chief
          ? await otherConsultantPatients(req, date, req.query.q ?? null)
          : [];
      res.json({ date, ...data, otherConsultants, serverTime: new Date().toISOString() });
    } catch (e) {
      handleError(res, e, "Gini Flow MO queue");
    }
  },
);

router.get("/giniflow/stations/mo/test-panels", moGate, async (req, res) => {
  try {
    res.json(await getTestPanels(undefined, req.query.visitId || null));
  } catch (e) {
    handleError(res, e, "Gini Flow test panels");
  }
});

router.get("/giniflow/stations/mo/:visitId", moGate, async (req, res) => {
  try {
    const editing = editState(req.params.visitId, editActor(req));
    editing.catch(() => {});
    const patient = await getMoPatient(req.params.visitId);
    if (!patient) return res.status(404).json({ error: "Visit not found" });
    res.json({ ...patient, edit: await editing });
  } catch (e) {
    handleError(res, e, "Gini Flow MO patient");
  }
});

router.post("/giniflow/stations/mo/:visitId/start", moGate, async (req, res) => {
  try {
    res.json(await startWorkup(req.params.visitId, req.doctor?.doctor_id ?? null));
  } catch (e) {
    handleError(res, e, "Gini Flow MO start");
  }
});

router.post("/giniflow/stations/mo/:visitId/prepare", moGate, async (req, res) => {
  try {
    res.json(await prepareWorkup(req.params.visitId, req.doctor?.doctor_id ?? null));
  } catch (e) {
    handleError(res, e, "Gini Flow MO prepare");
  }
});

// Reads the plan back and points at the controls below it: the test chips, the
// urgency, and the suggestion form. Writes NOTHING — the MO confirms what
// lights up, and that is what makes an AI read safe on this screen.
router.post(
  "/giniflow/stations/mo/:visitId/extract-plan",
  moGate,
  validate(giniflowPlanExtractSchema),
  async (req, res) => {
    try {
      res.json(await extractPlan(req.params.visitId, req.body.plan));
    } catch (e) {
      // A refusal the MO can act on — "write the plan first", "AI is not
      // configured" — carries its reason; only a real fault is a 500.
      e?.status && e.status < 500
        ? res.status(e.status).json({ error: e.message })
        : handleError(res, e, "Gini Flow MO plan extract");
    }
  },
);

router.put(
  "/giniflow/stations/mo/:visitId/plan",
  moGate,
  validate(giniflowPlanSchema),
  async (req, res) => {
    try {
      res.json(
        await savePlan(req.params.visitId, {
          plan: req.body.plan,
          source: req.body.source,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow MO plan");
    }
  },
);

router.get("/giniflow/stations/mo/:visitId/rx-text/:field", moGate, async (req, res) => {
  try {
    res.json(await getVisitRxText(req.params.visitId, req.params.field));
  } catch (e) {
    handleError(res, e, "Gini Flow MO Rx text");
  }
});

router.put(
  "/giniflow/stations/mo/:visitId/rx-text/:field",
  moGate,
  validate(giniflowRxTextSchema),
  async (req, res) => {
    try {
      res.json(
        await saveVisitRxText(
          req.params.visitId,
          req.params.field,
          req.body.text,
          req.doctor?.doctor_id ?? null,
        ),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow MO Rx text");
    }
  },
);

router.put(
  "/giniflow/stations/mo/:visitId/draft",
  moGate,
  validate(giniflowWorkupDraftSchema),
  async (req, res) => {
    try {
      res.json(
        await saveWorkupDraft(req.params.visitId, {
          draft: req.body,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow MO draft");
    }
  },
);

router.post(
  "/giniflow/stations/mo/:visitId/proposals",
  moGate,
  validate(giniflowProposalSchema),
  async (req, res) => {
    try {
      res.json(
        await addProposal(req.params.visitId, {
          ...req.body,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow MO proposal");
    }
  },
);

router.get("/giniflow/stations/mo/:visitId/advice-choices", moGate, async (req, res) => {
  try {
    res.json({ common: (await getVisitAdvice(req.params.visitId)).common });
  } catch (e) {
    doctorError(res, e, "Gini Flow MO advice choices");
  }
});

router.get("/giniflow/stations/mo/:visitId/suggestions", moGate, async (req, res) => {
  try {
    res.json({ suggestions: await listSuggestions(req.params.visitId) });
  } catch (e) {
    doctorError(res, e, "Gini Flow MO suggestions");
  }
});

router.put(
  "/giniflow/stations/mo/:visitId/suggestions/:field",
  moGate,
  validate(giniflowSuggestionSaveSchema),
  async (req, res) => {
    if (!SUGGESTION_FIELDS.includes(req.params.field)) {
      return res.status(400).json({ error: "Unknown suggestion" });
    }
    try {
      res.json({
        suggestion: await saveSuggestion(
          req.params.visitId,
          req.params.field,
          req.body.value,
          req.doctor?.doctor_id ?? null,
          undefined,
          { anyChief: overridesOwnership(req) },
        ),
      });
    } catch (e) {
      doctorError(res, e, "Gini Flow MO suggestion");
    }
  },
);

router.delete("/giniflow/stations/mo/proposals/:id", moGate, async (req, res) => {
  try {
    res.json(await withdrawProposal(req.params.id));
  } catch (e) {
    handleError(res, e, "Gini Flow MO proposal withdraw");
  }
});

router.post(
  "/giniflow/stations/mo/:visitId/tests",
  moGate,
  validate(giniflowOrderTestsSchema),
  async (req, res) => {
    try {
      res.json(
        await orderTests(req.params.visitId, {
          urgency: req.body.urgency,
          tests: req.body.tests,
          customTests: req.body.customTests,
          note: req.body.note,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow order tests");
    }
  },
);

router.post(
  "/giniflow/stations/mo/:visitId/tests/:orderId/remove",
  moGate,
  validate(giniflowRemoveOrderedTestSchema),
  async (req, res) => {
    try {
      await assertMoOwner(pool, req.params.visitId, req.doctor?.doctor_id ?? null);
      res.json(await removeOrderedTest(req, "MO"));
    } catch (e) {
      handleError(res, e, "Gini Flow MO remove test");
    }
  },
);

router.post(
  "/giniflow/stations/mo/:visitId/tests/:orderId/reschedule",
  moGate,
  validate(giniflowRescheduleOrderSchema),
  async (req, res) => {
    try {
      await assertMoOwner(pool, req.params.visitId, req.doctor?.doctor_id ?? null);
      res.json(await rescheduleOrderedTests(req, "MO"));
    } catch (e) {
      handleError(res, e, "Gini Flow MO reschedule tests");
    }
  },
);

router.put(
  "/giniflow/stations/mo/:visitId/tests/:orderId/note",
  moGate,
  validate(giniflowOrderNoteSchema),
  async (req, res) => {
    try {
      await assertMoOwner(pool, req.params.visitId, req.doctor?.doctor_id ?? null);
      res.json(await saveOrderNote(req));
    } catch (e) {
      handleError(res, e, "Gini Flow MO test note");
    }
  },
);

router.get("/giniflow/stations/mo/:visitId/tests-due", moGate, async (req, res) => {
  try {
    res.json(await getBillTestsDue(req.params.visitId));
  } catch (e) {
    handleError(res, e, "Gini Flow MO tests due");
  }
});

router.post(
  "/giniflow/stations/mo/:visitId/tests-due",
  moGate,
  validate(giniflowTestsDueDecisionSchema),
  async (req, res) => {
    try {
      res.json(
        await decideTestsDue(req.params.visitId, {
          ...req.body,
          actorId: req.doctor?.doctor_id ?? null,
          station: "mo",
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow MO tests due decision");
    }
  },
);

router.post("/giniflow/stations/mo/:visitId/takeover", moGate, async (req, res) => {
  try {
    res.json(await takeOver(req.params.visitId, req.doctor?.doctor_id ?? null));
  } catch (e) {
    handleError(res, e, "Gini Flow MO take over");
  }
});

router.post("/giniflow/stations/mo/:visitId/release", moGate, async (req, res) => {
  try {
    res.json(await releaseWorkup(req.params.visitId, req.doctor?.doctor_id ?? null));
  } catch (e) {
    handleError(res, e, "Gini Flow MO release");
  }
});

router.post("/giniflow/stations/mo/:visitId/ready", moGate, async (req, res) => {
  try {
    res.json(await readyForDoctor(req.params.visitId, req.doctor?.doctor_id ?? null));
  } catch (e) {
    handleError(res, e, "Gini Flow MO ready");
  }
});

// The MO's recorded reading of the reports — the gate the close now reads, and
// the referral when it says the consultant is needed (31 §5.2).
router.post(
  "/giniflow/stations/mo/:visitId/review-reports",
  moGate,
  requireCapability(CAP.GINIFLOW_MO_CLOSE),
  validate(giniflowReportReviewSchema),
  async (req, res) => {
    try {
      res.json(
        await reviewReports(req.params.visitId, {
          ...req.body,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow MO report review");
    }
  },
);

const closeOrFinalizeGate = async (req, res, next) => {
  try {
    if (hasCapability(req.doctor, CAP.GINIFLOW_MO_CLOSE)) return next();
    if (await visitChief(req.params.visitId)) return next();
    return res.status(403).json({ error: "You do not have permission to close this patient" });
  } catch (e) {
    handleError(res, e, "Gini Flow MO close");
  }
};

router.post(
  "/giniflow/stations/mo/:visitId/close",
  moGate,
  closeOrFinalizeGate,
  validate(giniflowMoCloseSchema),
  async (req, res) => {
    try {
      res.json(
        await closeWithoutDoctor(req.params.visitId, req.doctor?.doctor_id ?? null, undefined, {
          interactionReason: req.body.interactionReason ?? null,
        }),
      );
    } catch (e) {
      if (e?.blockingInteractions?.length)
        return res.status(409).json({
          error: e.message,
          code: "interactions_unacknowledged",
          interactions: e.blockingInteractions.map(({ key, severity, medicines, note }) => ({
            key,
            severity,
            medicines,
            note,
          })),
        });
      handleError(res, e, "Gini Flow MO close");
    }
  },
);

// ── Pharmacy ────────────────────────────────────────────────────────────────
// docs/gini-flow/16-PHARMACY-STATION-PLAN.md §8. The last station on the floor:
// when it marks a patient dispensed, the visit ends.
const pharmacyGate = requireCapability(CAP.GINIFLOW_STATION_PHARMACY);

// A refusal the counter can act on — "already dispensed", "say why it was not
// given", "external medicines are not ours" — is a 409/400 carrying the reason,
// never a 500.
const pharmacyError = (res, e, label) =>
  e?.status && e.status < 500
    ? res.status(e.status).json({ error: e.message })
    : handleError(res, e, label);

router.get(
  "/giniflow/stations/pharmacy/queue",
  pharmacyGate,
  validateQuery(giniflowStationSearchGroupQuerySchema),
  async (req, res) => {
    try {
      const date = await resolveDate(req.query.date);
      const data = await getPharmacyQueue(date, new Date(), undefined, {
        group: req.query.group ?? "all",
        q: req.query.q ?? null,
      });
      res.json({ date, ...data, serverTime: new Date().toISOString() });
    } catch (e) {
      pharmacyError(res, e, "Gini Flow pharmacy queue");
    }
  },
);

router.get("/giniflow/stations/pharmacy/handover/:patientId", pharmacyGate, async (req, res) => {
  try {
    const date = await resolveDate(req.query.date);
    res.json({
      date,
      ...(await getHandoverPatient(Number(req.params.patientId), date)),
      serverTime: new Date().toISOString(),
    });
  } catch (e) {
    pharmacyError(res, e, "Gini Flow pharmacy handover patient");
  }
});

router.post(
  "/giniflow/stations/pharmacy/handover/:patientId/dispense/:medId",
  pharmacyGate,
  validate(giniflowDispenseSchema),
  async (req, res) => {
    try {
      const date = await resolveDate(req.query.date);
      res.json(
        await markHandoverItem(Number(req.params.patientId), Number(req.params.medId), {
          status: req.body.status,
          reason: req.body.reason,
          qtyNote: req.body.qtyNote,
          actorName: req.doctor?.doctor_name ?? null,
          date,
        }),
      );
    } catch (e) {
      pharmacyError(res, e, "Gini Flow handover dispense");
    }
  },
);

router.post(
  "/giniflow/stations/pharmacy/handover/:patientId/dispense-all",
  pharmacyGate,
  async (req, res) => {
    try {
      const date = await resolveDate(req.query.date);
      res.json(
        await markHandoverAll(Number(req.params.patientId), {
          actorName: req.doctor?.doctor_name ?? null,
          date,
        }),
      );
    } catch (e) {
      pharmacyError(res, e, "Gini Flow handover dispense all");
    }
  },
);

router.get("/giniflow/stations/pharmacy/:visitId", pharmacyGate, async (req, res) => {
  try {
    const patient = await getPharmacyPatient(req.params.visitId);
    if (!patient) return res.status(404).json({ error: "Visit not found" });
    res.json({ ...patient, serverTime: new Date().toISOString() });
  } catch (e) {
    pharmacyError(res, e, "Gini Flow pharmacy patient");
  }
});

router.post(
  "/giniflow/stations/pharmacy/:visitId/dispense/:medId",
  pharmacyGate,
  validate(giniflowDispenseSchema),
  async (req, res) => {
    try {
      res.json(
        await dispenseItem(req.params.visitId, Number(req.params.medId), {
          status: req.body.status,
          reason: req.body.reason,
          qtyNote: req.body.qtyNote,
          actorId: req.doctor?.doctor_id ?? null,
          actorName: req.doctor?.doctor_name ?? null,
        }),
      );
    } catch (e) {
      pharmacyError(res, e, "Gini Flow dispense");
    }
  },
);

// The exit. The bulk mark and the two status moves are one transaction; the
// WhatsApp send is deliberately outside it, after the commit — and NOT awaited
// (PH-02). The visit is already closed by then, so making the pharmacist watch a
// spinner while a vendor HTTP call hangs would block a counter with a queue
// behind it for work that is already done. The screen learns the outcome from
// `card_sent_at` on the next poll.
// The counter closing a visit that never dispensed. Gated on its own capability
// rather than on either station, because both the prescription explainer and the
// pharmacist stand at that counter and either may be the last to see the patient.
router.post(
  "/giniflow/stations/:station(pharmacy|rx)/:visitId/end-visit",
  requireCapability(CAP.GINIFLOW_END_VISIT),
  async (req, res) => {
    try {
      res.json(
        await endVisit(req.params.visitId, {
          actorId: req.doctor?.doctor_id ?? null,
          actorRole: req.params.station === "rx" ? "rx" : "pharmacy",
          // The Rx desk's button declares the prescription explained and records
          // that step. The pharmacy's cannot: it may only close a patient the Rx
          // desk has already passed on.
          explained: req.params.station === "rx",
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow end visit");
    }
  },
);

router.post(
  "/giniflow/stations/pharmacy/:visitId/dispense-all",
  pharmacyGate,
  validate(giniflowDispenseAllSchema),
  async (req, res) => {
    try {
      const result = await dispenseAll(req.params.visitId, {
        actorId: req.doctor?.doctor_id ?? null,
        actorName: req.doctor?.doctor_name ?? null,
      });
      sendCardToPatient(req.params.visitId).catch((e) =>
        console.warn("[giniflow pharmacy] medicine card send failed:", e?.message),
      );
      res.json({ ...result, card: { sending: true } });
    } catch (e) {
      pharmacyError(res, e, "Gini Flow dispense all");
    }
  },
);

router.post("/giniflow/stations/pharmacy/:visitId/send-card", pharmacyGate, async (req, res) => {
  try {
    res.json(await sendCardToPatient(req.params.visitId, { force: true }));
  } catch (e) {
    pharmacyError(res, e, "Gini Flow send medicine card");
  }
});

// ── Referrals ───────────────────────────────────────────────────────────────
// docs/gini-flow/19-REFERRALS-STATION-PLAN.md §9. The one place a patient leaves
// the Gini floor and goes somewhere else — a tracker, not a form, because the
// question a referral asks stays open until the specialist answers it.
//
// Nothing here moves `current_status`: a referral is parallel to the chain, and
// the visit continues to pharmacy and exit exactly as it would have.

const rxGate = requireCapability(CAP.GINIFLOW_STATION_RX);
const printRxGate = requireCapability(CAP.GINIFLOW_PRINT_RX);
const explainersForAdmin = (req, rows) =>
  hasCapability(req.doctor, CAP.ADMIN) ? withExplainers(rows) : rows;

router.get(
  "/giniflow/stations/rx/queue",
  rxGate,
  validateQuery(giniflowStationQuerySchema),
  async (req, res) => {
    try {
      const date = await resolveDate(req.query.date);
      const queue = await getRxQueue(date, req.query.q ?? null);
      const notTaken = await attachPrescriptions(await getRxNotTaken(date, req.query.q ?? null));
      res.json({
        date,
        ...queue,
        explained: await explainersForAdmin(req, queue.explained),
        notTaken: await explainersForAdmin(req, notTaken),
        serverTime: new Date().toISOString(),
      });
    } catch (e) {
      handleError(res, e, "Gini Flow Rx queue");
    }
  },
);

router.post(
  "/giniflow/stations/rx/followups/mark-all",
  rxGate,
  validate(giniflowRxFollowupManySchema),
  async (req, res) => {
    try {
      res.json(await addRxFollowupMany(req.body.visitIds, req.body, req.doctor?.doctor_id ?? null));
    } catch (e) {
      handleError(res, e, "Gini Flow Rx mark all done");
    }
  },
);

router.get("/giniflow/stations/rx/:visitId", rxGate, async (req, res) => {
  try {
    const [patient] = await explainersForAdmin(req, [await getRxPatient(req.params.visitId)]);
    res.json(patient);
  } catch (e) {
    handleError(res, e, "Gini Flow Rx patient");
  }
});

router.post(
  "/giniflow/stations/rx/:visitId/followup",
  rxGate,
  validate(giniflowRxFollowupSchema),
  async (req, res) => {
    try {
      res.json(await addRxFollowup(req.params.visitId, req.body, req.doctor?.doctor_id ?? null));
    } catch (e) {
      handleError(res, e, "Gini Flow Rx follow-up");
    }
  },
);

router.post("/giniflow/stations/rx/:visitId/start", rxGate, async (req, res) => {
  try {
    res.json(await startRxExplain(req.params.visitId, req.doctor?.doctor_id ?? null));
  } catch (e) {
    handleError(res, e, "Gini Flow Rx start");
  }
});

router.post("/giniflow/stations/rx/:visitId/return", rxGate, async (req, res) => {
  try {
    res.json(await returnRxToQueue(req.params.visitId, req.doctor?.doctor_id ?? null));
  } catch (e) {
    handleError(res, e, "Gini Flow Rx return to queue");
  }
});

router.post("/giniflow/stations/rx/:visitId/explained", rxGate, async (req, res) => {
  try {
    res.json(await markRxExplained(req.params.visitId, req.doctor?.doctor_id ?? null));
  } catch (e) {
    handleError(res, e, "Gini Flow Rx explained");
  }
});

router.put(
  "/giniflow/stations/rx/:visitId/next-visit",
  rxGate,
  validate(giniflowEditNextVisitSchema),
  async (req, res) => {
    try {
      res.json(
        await saveVisitDates(req.params.visitId, req.body, {
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      handleError(res, e, "Gini Flow Rx visit dates");
    }
  },
);

router.post("/giniflow/stations/rx/:visitId/echo-handover", rxGate, async (req, res) => {
  try {
    res.json(await handOverEchoReport(req.params.visitId, req.doctor?.doctor_id ?? null));
  } catch (e) {
    handleError(res, e, "Gini Flow echo report hand-over");
  }
});

router.post("/giniflow/stations/rx/:visitId/reissue", printRxGate, async (req, res) => {
  try {
    res.json(await regenerateRx(req.params.visitId));
  } catch (e) {
    if (e.reason) return rxRefusal(res, e);
    handleError(res, e, "Gini Flow reissue prescription");
  }
});

router.get("/giniflow/stations/rx/:visitId/print", printRxGate, async (req, res) => {
  try {
    const file = await fetchRxFile(req.params.visitId);
    res.set("Content-Type", file.contentType);
    res.set("Content-Disposition", `inline; filename="${encodeURIComponent(file.fileName)}"`);
    res.set("Cache-Control", file.draft ? "no-store" : "private, max-age=60");
    res.send(file.bytes);
  } catch (e) {
    if (e.reason) return rxRefusal(res, e);
    handleError(res, e, "Gini Flow print prescription");
  }
});

router.get("/giniflow/stations/rx/:visitId/medicine-card.pdf", printRxGate, async (req, res) => {
  try {
    const { pdf, fileName } = await generateMedicineCardPdf(req.params.visitId);
    res.set("Content-Type", "application/pdf");
    res.set("Content-Disposition", `inline; filename="${fileName}"`);
    res.set("Cache-Control", "no-store");
    res.send(Buffer.from(pdf));
  } catch (e) {
    if (e.reason) return rxRefusal(res, e);
    handleError(res, e, "Gini Flow Rx counter medicine card");
  }
});

const referralsGate = requireCapability(CAP.GINIFLOW_REFERRALS);

// RF-03. The chips are not the desk. A consultant decides a referral from the
// Care plan and must be able to write one, but the coordinator's desk — every
// patient's referrals for the day, the specialist appointments, closing the loop
// — is not theirs, and 19 §9 never said it was. So the three VISIT-scoped
// endpoints the chips use take either capability, and everything else stays on
// GINIFLOW_REFERRALS alone.
const referralChipGate = requireCapability([CAP.GINIFLOW_REFERRALS, CAP.GINIFLOW_STATION_DOCTOR]);

// A refusal the desk can act on — "no phone number for Dr. Gupta", "a letter has
// been generated for this referral" — is a 409 carrying the sentence, never a 500.
const referralsError = (res, e, label) =>
  e?.status && e.status < 500
    ? res.status(e.status).json({ error: e.message })
    : handleError(res, e, label);

router.get(
  "/giniflow/referrals",
  referralsGate,
  validateQuery(giniflowReferralQuerySchema),
  async (req, res) => {
    try {
      const date = await resolveDate(req.query.date);
      const data = await getReferrals(date, { q: req.query.q ?? null });
      res.json({ date, ...data, serverTime: new Date().toISOString() });
    } catch (e) {
      referralsError(res, e, "Gini Flow referrals");
    }
  },
);

// The create form's Patient field is a picker, not free text: a referral with no
// patient_id is a letter nobody can find again (§4.2).
router.get(
  "/giniflow/referrals/patients",
  referralsGate,
  validateQuery(giniflowSearchQuerySchema),
  async (req, res) => {
    try {
      const date = await resolveDate(req.query.date);
      res.json({ date, patients: await searchReferralPatients(date, req.query.q) });
    } catch (e) {
      referralsError(res, e, "Gini Flow referral patient search");
    }
  },
);

// What the consultant's chips read — which specialties this visit has already
// been referred to, so a selected chip and a Finalize panel cannot disagree.
router.get("/giniflow/referrals/visit/:visitId", referralChipGate, async (req, res) => {
  try {
    res.json({ referrals: await referralsForVisit(req.params.visitId) });
  } catch (e) {
    referralsError(res, e, "Gini Flow visit referrals");
  }
});

router.post(
  "/giniflow/referrals",
  referralsGate,
  validate(giniflowReferralSchema),
  async (req, res) => {
    try {
      res.json(
        await createReferral(req.body.visitId, {
          ...req.body,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      referralsError(res, e, "Gini Flow create referral");
    }
  },
);

// The consultant's chip — specialty alone, the station fills in the rest (§5).
router.post(
  "/giniflow/referrals/visit/:visitId",
  referralChipGate,
  validate(giniflowReferralChipSchema),
  async (req, res) => {
    try {
      res.json(
        await createReferral(req.params.visitId, {
          ...req.body,
          source: "chip",
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      referralsError(res, e, "Gini Flow referral chip");
    }
  },
);

// Deselecting a chip. Refused with a 409 once a letter exists behind the row.
router.delete("/giniflow/referrals/:id", referralChipGate, async (req, res) => {
  try {
    res.json(
      await removeReferral(req.params.id, undefined, { actorId: req.doctor?.doctor_id ?? null }),
    );
  } catch (e) {
    referralsError(res, e, "Gini Flow remove referral");
  }
});

// The specialist's reply, and the medicines they started (brief §4.7, 19 §12.3).
//
// One call, not two: a reply saved without its medicines would tell the desk the
// loop was closed while Gini's prescriber still could not see the new drugs.
router.post(
  "/giniflow/referrals/:id/response",
  referralsGate,
  validate(giniflowReferralResponseSchema),
  async (req, res) => {
    try {
      res.json(
        await recordResponse(req.params.id, {
          note: req.body.note ?? null,
          medicines: req.body.medicines || [],
          complete: req.body.complete !== false,
          actorName: req.doctor?.short_name || req.doctor?.doctor_name || null,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      referralsError(res, e, "Gini Flow referral response");
    }
  },
);

// The letter, inline (§7.2, RF-05).
//
// The STORED file is authoritative when one exists: it is the letter the
// specialist was actually sent, and rendering fresh on every view would both
// cost a Puppeteer run per click and let the bytes on screen drift from the
// bytes on WhatsApp — the medicines are read live, so a letter viewed a week
// later would silently list a different prescription. A row with no stored file
// renders on demand, which is what makes the route work before Finalize has run.
router.get("/giniflow/referrals/:id/letter.pdf", referralsGate, async (req, res) => {
  try {
    // Proxied, never redirected: the storage bucket is private, so the public
    // URL Supabase composes 404s with "Bucket not found". Serve the stored
    // bytes when they are there and re-render when they are not — the letter
    // must open either way.
    const stored = await fetchStoredLetter(req.params.id);
    const { pdf, referral } = stored
      ? { pdf: stored, referral: await loadReferralHeader(req.params.id) }
      : await renderLetter(req.params.id);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `inline; filename="Referral_${String(referral.name || "patient").replace(/[^a-zA-Z0-9._-]/g, "_")}_${referral.specialty}.pdf"`,
    );
    res.send(pdf);
  } catch (e) {
    referralsError(res, e, "Gini Flow referral letter");
  }
});

router.post(
  "/giniflow/referrals/:id/letter",
  referralsGate,
  validate(giniflowReferralLetterSchema),
  async (req, res) => {
    try {
      res.json(await generateLetter(req.params.id, { force: !!req.body.force }));
    } catch (e) {
      referralsError(res, e, "Gini Flow generate referral letter");
    }
  },
);

router.post(
  "/giniflow/referrals/:id/send",
  referralsGate,
  validate(giniflowReferralSendSchema),
  async (req, res) => {
    try {
      res.json(await sendLetter(req.params.id, { to: req.body.to, force: !!req.body.force }));
    } catch (e) {
      referralsError(res, e, "Gini Flow send referral letter");
    }
  },
);

router.post(
  "/giniflow/referrals/:id/appointment",
  referralsGate,
  validate(giniflowReferralAppointmentSchema),
  async (req, res) => {
    try {
      res.json(
        await bookAppointment(req.params.id, {
          date: req.body.date,
          note: req.body.note,
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      referralsError(res, e, "Gini Flow book referral appointment");
    }
  },
);

router.post(
  "/giniflow/referrals/:id/complete",
  referralsGate,
  validate(giniflowReferralCompleteSchema),
  async (req, res) => {
    try {
      res.json(
        await completeReferral(req.params.id, undefined, {
          actorId: req.doctor?.doctor_id ?? null,
        }),
      );
    } catch (e) {
      referralsError(res, e, "Gini Flow complete referral");
    }
  },
);

const deskGate = requireCapability(CAP.BILLING_DESK);

const orderedCtx = (req) => ({
  actorId: req.doctor?.doctor_id ?? null,
  role: req.doctor?.role ?? null,
  ip: req.ip ?? null,
});

const ORDERED_SERVICE_ROUTES = [
  ["doctor", [doctorGate], [doctorGate, requireOwnVisit]],
  ["mo", [moGate], [moGate]],
  ["reception", [receptionGate], [deskGate]],
];

for (const [station, readGates, writeGates] of ORDERED_SERVICE_ROUTES) {
  const base = `/giniflow/stations/${station}/:visitId/services`;
  const label = `Gini Flow ${station} ordered services`;
  router.get(base, ...readGates, async (req, res) => {
    try {
      res.json(await orderedServicesFor(req.params.visitId));
    } catch (e) {
      handleError(res, e, label);
    }
  });
  router.get(
    `${base}/choices`,
    ...readGates,
    validateQuery(orderedServiceChoicesQuerySchema),
    async (req, res) => {
      try {
        res.json(await orderedServiceChoices(req.params.visitId, { q: req.query.q ?? "" }));
      } catch (e) {
        handleError(res, e, label);
      }
    },
  );
  router.post(base, ...writeGates, validate(orderedServiceAddSchema), async (req, res) => {
    try {
      res.json(
        await addOrderedService(req.params.visitId, req.body, orderedCtx(req), undefined, {
          priceLater: station !== "reception",
        }),
      );
    } catch (e) {
      handleError(res, e, label);
    }
  });
  router.post(
    `${base}/other`,
    ...writeGates,
    validate(orderedServiceOtherSchema),
    async (req, res) => {
      try {
        res.json(
          await addOtherProcedure(req.params.visitId, req.body, orderedCtx(req), undefined, {
            priceLater: station !== "reception",
          }),
        );
      } catch (e) {
        handleError(res, e, label);
      }
    },
  );
  router.post(
    `${base}/:lineId/remove`,
    ...writeGates,
    validate(orderedServiceRemoveSchema),
    async (req, res) => {
      try {
        res.json(
          await removeOrderedService(
            req.params.visitId,
            req.params.lineId,
            req.body,
            orderedCtx(req),
          ),
        );
      } catch (e) {
        handleError(res, e, label);
      }
    },
  );
}

export default router;

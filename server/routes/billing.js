import { Router } from "express";
import {
  deleteScannedReport,
  readScannedReport,
  scanBillReport,
  scannedBillSuggestion,
} from "../services/billing/scannedBillReports.js";
import { requireCapability } from "../middleware/auth.js";
import { removeOrderedLine } from "../services/billing/orderedLineRemoval.js";
import { getBillTestsDue } from "../services/giniflow/testsDue.js";
import { validate, validateQuery } from "../middleware/validate.js";
import { CAPABILITIES as CAP, REFUND_CAPABILITY } from "../../shared/permissions.js";
import {
  BILLING_DESK_LABELS,
  BILLING_PRICING_LABELS,
  billingCancelSchema,
  billingBillMembershipSchema,
  billingMembershipDietitianSchema,
  billingMembershipReverseSchema,
  billingMembershipCardEditSchema,
  billingMembershipCardCreateSchema,
  billingMembershipSearchQuerySchema,
  billingMembershipRegisterQuerySchema,
  BILLING_MEMBERSHIP_REGISTER_LABELS,
  billingEditSaveSchema,
  billingEditVersionSchema,
  billingCategorySetSchema,
  billingConsultantSetSchema,
  billingAccountMoveSchema,
  billingPaymentModeSchema,
  billingCodeAddSchema,
  billingConsultationSuggestionQuerySchema,
  billingDraftDeleteSchema,
  billingLinePriceSchema,
  billingFinalDiscountSchema,
  billingManualDiscountSchema,
  billingDraftOpenSchema,
  billingCreditLimitRequestSchema,
  billingDeskDuesQuerySchema,
  billingDuesQuerySchema,
  billingExtraLimitRemoveSchema,
  billingFinaliseSchema,
  billingItemSearchQuerySchema,
  billingPatientSearchQuerySchema,
  billingLabCaseLinesAddSchema,
  billingLabCaseTestsQuerySchema,
  billingLineAddSchema,
  billingLineQuantitySchema,
  billingLineRemoveSchema,
  billingMyShiftsQuerySchema,
  billingNewItemRequestSchema,
  billingPaidAtReceptionQuerySchema,
  billingPaymentsTakeSchema,
  billingPayAndFinaliseSchema,
  billingDepositHoldersQuerySchema,
  billingDepositReceiveSchema,
  billingDepositConsentSchema,
  billingDepositIpdSchema,
  billingDepositPayOutSchema,
  billingDepositRefundRequestSchema,
  billingDepositTransferSchema,
  billingDepositVoidSchema,
  billingClearHealthraySchema,
  billingConsultantChangeConfirmSchema,
  billingConsultantChangeDismissSchema,
  billingPayOutSchema,
  billingPdfQuerySchema,
  billingEstimateItemsQuerySchema,
  billingEstimateSchema,
  billingPreviewSchema,
  billingReportScanSchema,
  billingReceiptQuerySchema,
  billingRefundModeSchema,
  billingRefundPayerSchema,
  billingRefundRevertSchema,
  billingRefundPreviewSchema,
  billingRefundBoardQuerySchema,
  billingRefundReceiptQuerySchema,
  billingRefundRequestSchema,
  billingRepeatRequestSchema,
  billingRequestApproveSchema,
  billingRequestListQuerySchema,
  billingRequestSearchQuerySchema,
  billingRequestRejectSchema,
  billingRuleTestSchema,
  billingShiftAdminCloseSchema,
  billingShiftCloseSchema,
  billingShiftListQuerySchema,
  billingShiftOpenSchema,
  billingShiftSkipCloseSchema,
  giniflowArrivalsQuerySchema,
} from "../schemas/index.js";
import { billingRoute, sendFailure, sendXlsx } from "./billingHttp.js";
import { auditContext } from "../services/billing/audit.js";
import { priceBill } from "../services/billing/priceBill.js";
import { estimateCodes, estimateItems, priceEstimate } from "../services/billing/estimate.js";
import { generateBillPdf, generateCreditNotePdf } from "../services/billing/billPdf.js";
import { generateReceiptPdf, generateRefundReceiptPdf } from "../services/billing/receiptPdf.js";
import * as creditNotes from "../services/billing/creditNotes.js";
import * as bills from "../services/billing/bills.js";
import {
  addBillLine,
  changeBillConsultant,
  removeBillLine,
  saveBillEdit,
} from "../services/billing/billConsultantVisit.js";
import * as billEdit from "../services/billing/billEdit.js";
import * as memberships from "../services/billing/membershipCards.js";
import { listPlans } from "../services/billing/membershipPlans.js";
import { membershipRegister } from "../services/billing/membershipRegister.js";
import * as payments from "../services/billing/payments.js";
import * as consultantChange from "../services/billing/consultantChange.js";
import {
  getDeposit,
  payOutRefund,
  readConsent,
  receiveDeposit,
  requestRefund,
  transferToIpd,
  transferToPatient,
  uploadConsent,
  voidDeposit,
} from "../services/billing/deposits.js";
import {
  generateDepositReceiptPdf,
  generateDepositSlipPdf,
} from "../services/billing/depositReceiptPdf.js";
import {
  askCreditLimit,
  patientCredit,
  removeExtraLimit,
} from "../services/billing/creditLimitRequests.js";
import { duesToday } from "../services/billing/dues.js";
import { changeRefundMode } from "../services/billing/refundMode.js";
import { changeRefundPayer, refundPayers } from "../services/billing/refundPayer.js";
import { depositHolders } from "../services/billing/depositHolders.js";
import { creditHistory } from "../services/billing/creditHistory.js";
import { listReverted, revertCredit } from "../services/billing/refundRevert.js";
import { refundBoard } from "../services/billing/refundBoard.js";
import * as shifts from "../services/billing/cashShifts.js";
import { shiftHandover } from "../services/billing/staffDashboard.js";
import { shiftCollections } from "../services/billing/shiftCollections.js";
import { collectionsWorkbook } from "../services/billing/shiftCollectionsExport.js";
import { logAuditAccess } from "../services/billing/auditReport.js";
import {
  SHIFT_COLLECTIONS_LABELS,
  shiftCollectionsQuerySchema,
} from "../schemas/billingReports.js";
import * as requests from "../services/billing/billingRequests.js";
import {
  consultationSuggestion,
  notPricedForVisit,
  orderedNotBilledForVisit,
  orderedTestsForVisit,
} from "../services/billing/visitLines.js";
import { addLabCaseTests, labCaseSuggestion } from "../services/billing/labCaseLines.js";
import { healthrayBillSuggestion } from "../services/billing/healthrayBillLines.js";
import { openDeskDraft } from "../services/billing/deskOpen.js";
import { paidAtReception } from "../services/billing/receptionOrders.js";
import { deskSettings } from "../services/billing/billingSettings.js";
import { searchDeskItems } from "../services/billing/serviceItems.js";
import { billingChanged, counterPatients } from "../services/billing/counterPatients.js";
import { patientBills, searchCounterPatients } from "../services/billing/patientLookup.js";
import { consultantOptions } from "../services/billing/billConsultant.js";
import { billAccount, moveBillAccount } from "../services/billing/billAccount.js";
import { correctPaymentMode, paymentsWithRights } from "../services/billing/paymentCorrection.js";

const router = Router();
const BASE = "/billing";
const desk = requireCapability(CAP.BILLING_DESK);
const refundDesk = [desk, requireCapability(REFUND_CAPABILITY)];
const refundWithEdit = (req, res, next) =>
  req.body?.refund_lines?.length ? requireCapability(REFUND_CAPABILITY)(req, res, next) : next();
const master = requireCapability(CAP.BILLING_MASTER);
const editFinal = requireCapability(CAP.BILLING_EDIT_FINAL);
const reassign = requireCapability(CAP.BILLING_REASSIGN);
const membershipRegisterGate = requireCapability(CAP.BILLING_MEMBERSHIP_REGISTER);
const membershipEdit = requireCapability(CAP.BILLING_MEMBERSHIP_EDIT);

const run = billingRoute;

const ctx = (req) => ({ ...auditContext(req), role: req.doctor?.role ?? null });

const estimateInput = (req) => ({
  lines: req.body.lines.map((line) => ({
    item: line.item_id,
    quantity: line.quantity,
    agreedRate: line.agreed_rate,
  })),
  category: req.body.category,
  codes: req.body.codes,
  patient: { age: req.body.age ?? null, gender: req.body.gender ?? null },
  homeCollection: req.body.home_collection === true,
  manualDiscount: req.body.manual_discount,
  role: req.doctor.role,
});

router.get(
  `${BASE}/estimate/items`,
  desk,
  validateQuery(billingEstimateItemsQuerySchema, BILLING_DESK_LABELS),
  run("Estimate tests", 200, (req) =>
    estimateItems({ q: req.query.q, category: req.query.category, offset: req.query.offset }),
  ),
);

router.post(
  `${BASE}/estimate`,
  desk,
  validate(billingEstimateSchema, BILLING_PRICING_LABELS),
  run("Bill estimate", 200, (req) => priceEstimate(estimateInput(req))),
);

router.post(
  `${BASE}/estimate/codes`,
  desk,
  validate(billingEstimateSchema, BILLING_PRICING_LABELS),
  run("Estimate discount codes", 200, (req) => estimateCodes(estimateInput(req))),
);

router.use(BASE, (req, res, next) => {
  if (req.method !== "GET") res.on("finish", billingChanged);
  next();
});

const pricedLines = (lines) =>
  lines.map((line) => ({
    item: line.item_id,
    quantity: line.quantity,
    visitType: line.visit_type,
    doctorId: line.doctor_id,
  }));

const pricing = (req) => ({
  lines: pricedLines(req.body.lines),
  category: req.body.category,
  date: req.body.date,
  visitType: req.body.visit_type,
  doctorId: req.body.doctor_id,
  codes: req.body.codes,
  role: req.doctor.role,
});

const shiftFilters = (req) => ({
  from: req.query.from,
  to: req.query.to,
  status: req.query.status,
  limit: req.query.limit,
});

const requestFilters = (req) => ({
  status: req.query.status,
  kind: req.query.kind,
  visitId: req.query.visit_id,
  limit: req.query.limit,
});

const pdfRoute = (context, make) =>
  async function send(req, res) {
    try {
      const made = await make(req);
      res.set("Content-Type", "application/pdf");
      res.set("Content-Disposition", `inline; filename="${made.filename}"`);
      res.set("Content-Length", String(made.pdf.length));
      return res.send(made.pdf);
    } catch (e) {
      return sendFailure(context, res, e);
    }
  };

router.post(
  `${BASE}/preview`,
  desk,
  validate(billingPreviewSchema, BILLING_PRICING_LABELS),
  run("Billing preview", 200, (req) =>
    priceBill({
      ...pricing(req),
      patientId: req.body.patient_id,
      appointmentId: req.body.appointment_id,
    }),
  ),
);

router.get(
  `${BASE}/desk-settings`,
  desk,
  run("Desk billing settings", 200, () => deskSettings()),
);

router.get(
  `${BASE}/items/search`,
  desk,
  validateQuery(billingItemSearchQuerySchema, BILLING_DESK_LABELS),
  run("Item search", 200, (req) =>
    searchDeskItems({
      q: req.query.q,
      limit: req.query.limit,
      category: req.query.category,
      doctorId: req.query.doctor_id,
    }),
  ),
);

router.get(
  `${BASE}/consultation-suggestion`,
  desk,
  validateQuery(billingConsultationSuggestionQuerySchema, BILLING_DESK_LABELS),
  run("Consultation suggestion", 200, (req) => consultationSuggestion(req.query.bill_id, ctx(req))),
);

router.get(
  `${BASE}/lab-case-tests`,
  desk,
  validateQuery(billingLabCaseTestsQuerySchema, BILLING_DESK_LABELS),
  run("Lab report tests", 200, (req) => labCaseSuggestion(req.query.bill_id, ctx(req))),
);

router.get(
  `${BASE}/healthray-bill-lines`,
  desk,
  validateQuery(billingLabCaseTestsQuerySchema, BILLING_DESK_LABELS),
  run("HealthRay bill lines", 200, (req) => healthrayBillSuggestion(req.query.bill_id, ctx(req))),
);

router.get(
  `${BASE}/scanned-bill-lines`,
  desk,
  validateQuery(billingLabCaseTestsQuerySchema, BILLING_DESK_LABELS),
  run("Scanned report lines", 200, (req) => scannedBillSuggestion(req.query.bill_id, ctx(req))),
);

router.post(
  `${BASE}/bills/:billId/scanned-reports`,
  desk,
  validate(billingReportScanSchema, BILLING_DESK_LABELS),
  run("Scan billing report", 200, (req, res) => {
    const cancel = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) cancel.abort();
    });
    return scanBillReport(req.params.billId, req.body, ctx(req), undefined, {
      signal: cancel.signal,
    });
  }),
);

router.delete(
  `${BASE}/scanned-reports/:documentId`,
  desk,
  run("Delete scanned report", 200, (req) => deleteScannedReport(req.params.documentId, ctx(req))),
);

router.get(`${BASE}/scanned-reports/:documentId/file`, desk, async (req, res) => {
  try {
    const report = await readScannedReport(req.params.documentId);
    res.set("Content-Type", report.mimeType);
    res.set("Content-Disposition", `inline; filename="${encodeURIComponent(report.fileName)}"`);
    res.set("Cache-Control", "private, max-age=300");
    return res.send(report.buffer);
  } catch (e) {
    return sendFailure("Scanned report", res, e);
  }
});

router.get(
  `${BASE}/suggested-codes`,
  desk,
  validateQuery(billingLabCaseTestsQuerySchema, BILLING_DESK_LABELS),
  run("Suggested discount codes", 200, (req) => bills.suggestCodes(req.query.bill_id, ctx(req))),
);

router.get(
  `${BASE}/paid-at-reception`,
  desk,
  validateQuery(billingPaidAtReceptionQuerySchema, BILLING_DESK_LABELS),
  run("Paid at reception", 200, (req) => paidAtReception(req.query.visit_id)),
);

router.get(
  `${BASE}/counter/patients`,
  desk,
  validateQuery(giniflowArrivalsQuerySchema, BILLING_DESK_LABELS),
  run("Counter patient list", 200, async (req) => ({
    ...(await counterPatients(req.query.date, req.query.q || "")),
    serverTime: new Date().toISOString(),
  })),
);

router.get(
  `${BASE}/counter/patient-search`,
  desk,
  validateQuery(billingPatientSearchQuerySchema, BILLING_DESK_LABELS),
  run("Counter patient search", 200, (req) =>
    searchCounterPatients(req.query.q, undefined, { byBillNumber: true }),
  ),
);

router.get(
  `${BASE}/patients/:patientId/bills`,
  desk,
  run("Patient bills", 200, (req) => patientBills(req.params.patientId)),
);

router.get(
  `${BASE}/visits/:visitId/bills`,
  desk,
  run("Visit bills", 200, (req) => bills.listVisitBills(req.params.visitId)),
);

router.post(
  `${BASE}/visits/:visitId/bills`,
  desk,
  validate(billingDraftOpenSchema, BILLING_DESK_LABELS),
  run("Open draft bill", 200, (req) => openDeskDraft(req.params.visitId, ctx(req))),
);

router.get(
  `${BASE}/consultant-changes`,
  desk,
  run("Consultant changes waiting", 200, (req) =>
    consultantChange.pendingConsultantChanges(ctx(req)),
  ),
);

router.get(
  `${BASE}/visits/:visitId/consultant-change`,
  desk,
  run("Consultant change waiting", 200, (req) =>
    consultantChange.consultantChangeForVisit(req.params.visitId, ctx(req)),
  ),
);

router.post(
  `${BASE}/consultant-changes/:changeId/confirm`,
  desk,
  validate(billingConsultantChangeConfirmSchema, BILLING_DESK_LABELS),
  run("Confirm the consultant change", 200, (req) =>
    consultantChange.confirmConsultantChange(req.params.changeId, req.body, ctx(req)),
  ),
);

router.post(
  `${BASE}/consultant-changes/:changeId/dismiss`,
  desk,
  validate(billingConsultantChangeDismissSchema, BILLING_DESK_LABELS),
  run("Dismiss the consultant change", 200, (req) =>
    consultantChange.dismissConsultantChange(req.params.changeId, req.body, ctx(req)),
  ),
);

router.get(
  `${BASE}/visits/:visitId/not-priced`,
  desk,
  run("Tests without a price", 200, (req) => notPricedForVisit(req.params.visitId)),
);

router.get(
  `${BASE}/visits/:visitId/not-billed`,
  desk,
  run("Ordered tests not on a bill", 200, (req) => orderedNotBilledForVisit(req.params.visitId)),
);

router.get(
  `${BASE}/visits/:visitId/tests-due`,
  desk,
  run("Tests due again", 200, (req) => getBillTestsDue(req.params.visitId)),
);

router.get(
  `${BASE}/visits/:visitId/repeat-requests`,
  desk,
  run("Tests ordered again", 200, (req) => requests.visitRepeatRequests(req.params.visitId)),
);

router.get(
  `${BASE}/visits/:visitId/ordered-tests`,
  desk,
  run("Tests ordered today", 200, (req) => orderedTestsForVisit(req.params.visitId)),
);

router.get(
  `${BASE}/bills/:billId`,
  desk,
  run("Read bill", 200, async (req) => {
    await bills.clearReceptionLinesOfBill(req.params.billId, ctx(req));
    return bills.readBill(req.params.billId);
  }),
);

router.post(
  `${BASE}/bills/:billId/lines`,
  desk,
  validate(billingLineAddSchema, BILLING_DESK_LABELS),
  run("Add bill line", 200, (req) => addBillLine(req.params.billId, req.body, ctx(req))),
);

router.post(
  `${BASE}/bills/:billId/lab-case-lines`,
  desk,
  validate(billingLabCaseLinesAddSchema, BILLING_DESK_LABELS),
  run("Add lab report tests", 200, (req) => addLabCaseTests(req.params.billId, req.body, ctx(req))),
);

router.patch(
  `${BASE}/bills/:billId/lines/:lineId`,
  desk,
  validate(billingLineQuantitySchema, BILLING_DESK_LABELS),
  run("Change line quantity", 200, (req) =>
    bills.changeQuantity(req.params.billId, req.params.lineId, req.body, ctx(req)),
  ),
);

router.post(
  `${BASE}/bills/:billId/lines/:lineId/remove`,
  desk,
  validate(billingLineRemoveSchema, BILLING_DESK_LABELS),
  run("Remove bill line", 200, (req) =>
    req.body.cancel_reason
      ? removeOrderedLine(req.params.billId, req.params.lineId, req.body, ctx(req))
      : removeBillLine(req.params.billId, req.params.lineId, req.body, ctx(req)),
  ),
);

router.post(
  `${BASE}/bills/:billId/packages/:packageItemId/remove`,
  desk,
  validate(billingLineRemoveSchema, BILLING_DESK_LABELS),
  run("Remove bill package", 200, (req) =>
    bills.removePackage(req.params.billId, req.params.packageItemId, req.body, ctx(req)),
  ),
);

router.post(
  `${BASE}/bills/:billId/packages/:packageItemId/discount`,
  desk,
  validate(billingManualDiscountSchema, BILLING_DESK_LABELS),
  run("Set a package discount", 200, (req) =>
    bills.setPackageDiscount(req.params.billId, req.params.packageItemId, req.body, ctx(req)),
  ),
);

router.post(
  `${BASE}/bills/:billId/codes`,
  desk,
  validate(billingCodeAddSchema, BILLING_DESK_LABELS),
  run("Add discount code", 200, (req) => bills.addCode(req.params.billId, req.body, ctx(req))),
);

router.delete(
  `${BASE}/bills/:billId/codes/:code`,
  desk,
  run("Remove discount code", 200, (req) =>
    bills.removeCode(req.params.billId, { code: req.params.code }, ctx(req)),
  ),
);

router.get(
  `${BASE}/bills/:billId/consultants`,
  desk,
  run("Bill consultant choices", 200, (req) => consultantOptions(req.params.billId)),
);

router.patch(
  `${BASE}/bills/:billId/consultant`,
  desk,
  validate(billingConsultantSetSchema, BILLING_DESK_LABELS),
  run("Set bill consultant", 200, (req) =>
    changeBillConsultant(req.params.billId, req.body, ctx(req)),
  ),
);

router.patch(
  `${BASE}/bills/:billId/category`,
  desk,
  validate(billingCategorySetSchema, BILLING_DESK_LABELS),
  run("Set bill category", 200, (req) => bills.setCategory(req.params.billId, req.body, ctx(req))),
);

router.post(
  `${BASE}/bills/:billId/finalise`,
  desk,
  validate(billingFinaliseSchema, BILLING_DESK_LABELS),
  run("Finalise bill", 200, (req) => bills.finaliseBill(req.params.billId, req.body, ctx(req))),
);

router.post(
  `${BASE}/bills/:billId/lines/:lineId/discount`,
  desk,
  validate(billingManualDiscountSchema, BILLING_DESK_LABELS),
  run("Set a line discount", 200, (req) =>
    bills.setLineDiscount(req.params.billId, req.params.lineId, req.body, ctx(req)),
  ),
);

router.post(
  `${BASE}/bills/:billId/discount`,
  desk,
  validate(billingManualDiscountSchema, BILLING_DESK_LABELS),
  run("Set the bill discount", 200, (req) =>
    bills.setBillDiscount(req.params.billId, req.body, ctx(req)),
  ),
);

router.post(
  `${BASE}/bills/:billId/final-discount/preview`,
  desk,
  validate(billingFinalDiscountSchema, BILLING_DESK_LABELS),
  run("Preview a discount on a final bill", 200, (req) =>
    creditNotes.previewFinalDiscount(req.params.billId, req.body),
  ),
);

router.post(
  `${BASE}/bills/:billId/final-discount`,
  desk,
  validate(billingFinalDiscountSchema, BILLING_DESK_LABELS),
  run("Discount a final bill", 200, (req) =>
    creditNotes.discountFinalBill(req.params.billId, req.body, ctx(req)),
  ),
);

router.post(
  `${BASE}/bills/:billId/lines/:lineId/price`,
  desk,
  validate(billingLinePriceSchema, BILLING_DESK_LABELS),
  run("Set this patient's price", 200, (req) =>
    bills.setLinePrice(req.params.billId, req.params.lineId, req.body, ctx(req)),
  ),
);

router.get(
  `${BASE}/memberships/plans`,
  desk,
  run("Membership plans on sale", 200, () => listPlans({ activeOnly: true })),
);

router.get(
  `${BASE}/membership-register`,
  membershipRegisterGate,
  validateQuery(billingMembershipRegisterQuerySchema, BILLING_MEMBERSHIP_REGISTER_LABELS),
  run("Membership register", 200, (req) => membershipRegister(req.query)),
);

router.get(
  `${BASE}/memberships/search`,
  desk,
  validateQuery(billingMembershipSearchQuerySchema, BILLING_DESK_LABELS),
  run("Search membership cards", 200, (req) => memberships.searchCards(req.query)),
);

router.get(
  `${BASE}/patients/:patientId/memberships`,
  desk,
  run("Patient membership cards", 200, (req) => memberships.cardsOfPatient(req.params.patientId)),
);

router.post(
  `${BASE}/memberships`,
  membershipEdit,
  validate(billingMembershipCardCreateSchema, BILLING_DESK_LABELS),
  run("Add a membership card", 201, (req) => memberships.createCard(req.body, ctx(req))),
);

router.get(
  `${BASE}/memberships/:cardId`,
  desk,
  run("Membership card", 200, (req) => memberships.cardDetail(req.params.cardId)),
);

router.patch(
  `${BASE}/memberships/:cardId`,
  membershipEdit,
  validate(billingMembershipCardEditSchema, BILLING_DESK_LABELS),
  run("Edit a membership card", 200, (req) =>
    memberships.editCard(req.params.cardId, req.body, ctx(req)),
  ),
);

router.post(
  `${BASE}/memberships/:cardId/dietitian`,
  desk,
  validate(billingMembershipDietitianSchema, BILLING_DESK_LABELS),
  run("Use a dietitian visit", 201, (req) =>
    memberships.useDietitianManually(req.params.cardId, req.body, ctx(req)),
  ),
);

router.post(
  `${BASE}/memberships/uses/:useId/reverse`,
  desk,
  validate(billingMembershipReverseSchema, BILLING_DESK_LABELS),
  run("Reverse a card use", 200, (req) =>
    memberships.reverseUse(req.params.useId, req.body, ctx(req)),
  ),
);

router.put(
  `${BASE}/bills/:billId/membership`,
  desk,
  validate(billingBillMembershipSchema, BILLING_DESK_LABELS),
  run("Apply a membership card", 200, (req) =>
    bills.setMembershipCard(req.params.billId, req.body, ctx(req)),
  ),
);

router.post(
  `${BASE}/bills/:billId/edit/start`,
  editFinal,
  validate(billingEditVersionSchema, BILLING_DESK_LABELS),
  run("Start editing a final bill", 200, (req) =>
    billEdit.startEdit(req.params.billId, req.body, ctx(req)),
  ),
);

router.get(
  `${BASE}/bills/:billId/edit/preview`,
  editFinal,
  run("Preview a bill edit", 200, (req) =>
    billEdit.previewEdit(req.params.billId, undefined, {
      refundLines: String(req.query.refund_lines ?? "")
        .split(",")
        .filter(Boolean),
      refundMode: req.query.refund_mode,
      ctx: ctx(req),
    }),
  ),
);

router.post(
  `${BASE}/bills/:billId/edit/save`,
  editFinal,
  refundWithEdit,
  validate(billingEditSaveSchema, BILLING_DESK_LABELS),
  run("Save a bill edit", 200, (req) => saveBillEdit(req.params.billId, req.body, ctx(req))),
);

router.post(
  `${BASE}/bills/:billId/edit/discard`,
  editFinal,
  validate(billingEditVersionSchema, BILLING_DESK_LABELS),
  run("Discard a bill edit", 200, (req) =>
    billEdit.discardEdit(req.params.billId, req.body, ctx(req)),
  ),
);

router.post(
  `${BASE}/bills/:billId/save-draft`,
  desk,
  validate(billingDraftOpenSchema, BILLING_DESK_LABELS),
  run("Save draft bill", 200, (req) => bills.saveDraft(req.params.billId, ctx(req))),
);

router.post(
  `${BASE}/bills/:billId/discard-draft`,
  desk,
  validate(billingDraftOpenSchema, BILLING_DESK_LABELS),
  run("Discard draft bill", 200, (req) => bills.discardDraft(req.params.billId, ctx(req))),
);

router.post(
  `${BASE}/bills/:billId/delete-draft`,
  desk,
  validate(billingDraftDeleteSchema, BILLING_DESK_LABELS),
  run("Delete draft bill", 200, (req) => bills.deleteDraft(req.params.billId, req.body, ctx(req))),
);

router.post(
  `${BASE}/bills/:billId/cancel`,
  desk,
  validate(billingCancelSchema, BILLING_DESK_LABELS),
  run("Cancel bill", 200, (req) => bills.cancelBill(req.params.billId, req.body, ctx(req))),
);

router.post(
  `${BASE}/bills/:billId/payments`,
  desk,
  validate(billingPaymentsTakeSchema, BILLING_DESK_LABELS),
  run("Take payment", 201, (req) => payments.takePayments(req.params.billId, req.body, ctx(req))),
);

router.post(
  `${BASE}/bills/:billId/pay-and-finalise`,
  desk,
  validate(billingPayAndFinaliseSchema, BILLING_DESK_LABELS),
  run("Take payment and finalise", 201, (req) =>
    bills.payAndFinalise(req.params.billId, req.body, ctx(req)),
  ),
);

router.post(
  `${BASE}/bills/:billId/clear-healthray`,
  desk,
  validate(billingClearHealthraySchema, BILLING_DESK_LABELS),
  run("Mark paid in HealthRay", 201, (req) =>
    bills.clearHealthrayAtDesk(req.params.billId, req.body, ctx(req)),
  ),
);

router.get(
  `${BASE}/bills/:billId/payments`,
  desk,
  run("Bill payments", 200, async (req) => {
    const [list, rights] = await Promise.all([
      payments.listPayments(req.params.billId),
      paymentsWithRights(req.params.billId, ctx(req)),
    ]);
    return list.map((payment) => ({ ...payment, ...rights.get(payment.id) }));
  }),
);

router.get(
  `${BASE}/bills/:billId/account`,
  reassign,
  run("Bill account", 200, (req) => billAccount(req.params.billId, ctx(req))),
);

router.post(
  `${BASE}/bills/:billId/account`,
  reassign,
  validate(billingAccountMoveSchema, BILLING_DESK_LABELS),
  run("Move bill account", 200, (req) => moveBillAccount(req.params.billId, req.body, ctx(req))),
);

router.patch(
  `${BASE}/payments/:paymentId/mode`,
  desk,
  validate(billingPaymentModeSchema, BILLING_DESK_LABELS),
  run("Correct payment mode", 200, (req) =>
    correctPaymentMode(req.params.paymentId, req.body, ctx(req)),
  ),
);

router.get(
  `${BASE}/bills/:billId/bill.pdf`,
  desk,
  pdfRoute("Bill PDF", (req) => generateBillPdf(req.params.billId, ctx(req))),
);

router.get(
  `${BASE}/bills/:billId/receipt.pdf`,
  desk,
  validateQuery(billingReceiptQuerySchema, BILLING_DESK_LABELS),
  pdfRoute("Receipt PDF", (req) =>
    generateReceiptPdf(
      req.params.billId,
      { payment_id: req.query.payment_id, receipt_no: req.query.receipt_no },
      ctx(req),
    ),
  ),
);

router.get(
  `${BASE}/deposits`,
  desk,
  validateQuery(billingDepositHoldersQuerySchema, BILLING_DESK_LABELS),
  run("Patients with a deposit", 200, (req) =>
    depositHolders({ q: req.query.q, page: req.query.page }),
  ),
);

router.get(
  `${BASE}/patients/:patientId/deposit`,
  desk,
  run("Patient deposit", 200, (req) => getDeposit(req.params.patientId, undefined, ctx(req))),
);

router.post(
  `${BASE}/patients/:patientId/deposit`,
  desk,
  validate(billingDepositReceiveSchema, BILLING_DESK_LABELS),
  run("Receive deposit", 201, (req) => receiveDeposit(req.params.patientId, req.body, ctx(req))),
);

router.post(
  `${BASE}/patients/:patientId/deposit/consent`,
  master,
  validate(billingDepositConsentSchema, BILLING_DESK_LABELS),
  run("Deposit consent", 201, (req) => uploadConsent(req.params.patientId, req.body, ctx(req))),
);

router.get(`${BASE}/deposit-consents/:documentId/file`, desk, async (req, res) => {
  try {
    const consent = await readConsent(req.params.documentId);
    res.set("Content-Type", consent.mimeType);
    res.set("Content-Disposition", `inline; filename="${encodeURIComponent(consent.fileName)}"`);
    res.set("Cache-Control", "private, max-age=300");
    return res.send(consent.buffer);
  } catch (e) {
    return sendFailure("Deposit consent", res, e);
  }
});

router.post(
  `${BASE}/patients/:patientId/deposit/transfer`,
  master,
  validate(billingDepositTransferSchema, BILLING_DESK_LABELS),
  run("Move deposit to a patient", 201, (req) =>
    transferToPatient(req.params.patientId, req.body, ctx(req)),
  ),
);

router.post(
  `${BASE}/patients/:patientId/deposit/ipd`,
  master,
  validate(billingDepositIpdSchema, BILLING_DESK_LABELS),
  run("Move deposit to IPD", 201, (req) => transferToIpd(req.params.patientId, req.body, ctx(req))),
);

router.post(
  `${BASE}/patients/:patientId/deposit/refund-request`,
  refundDesk,
  validate(billingDepositRefundRequestSchema, BILLING_DESK_LABELS),
  run("Deposit refund request", 201, (req) =>
    requestRefund(req.params.patientId, req.body, ctx(req)),
  ),
);

router.post(
  `${BASE}/deposit-refunds/:requestId/pay-out`,
  refundDesk,
  validate(billingDepositPayOutSchema, BILLING_DESK_LABELS),
  run("Pay out deposit refund", 201, (req) =>
    payOutRefund(req.params.requestId, req.body, ctx(req)),
  ),
);

router.post(
  `${BASE}/deposit-entries/:entryId/void`,
  desk,
  validate(billingDepositVoidSchema, BILLING_DESK_LABELS),
  run("Void deposit receipt", 200, (req) => voidDeposit(req.params.entryId, req.body, ctx(req))),
);

router.get(
  `${BASE}/deposit-entries/:entryId/slip.pdf`,
  desk,
  pdfRoute("Deposit slip PDF", (req) => generateDepositSlipPdf(req.params.entryId)),
);

router.get(
  `${BASE}/deposit-receipts/:paymentId/receipt.pdf`,
  desk,
  pdfRoute("Deposit receipt PDF", (req) => generateDepositReceiptPdf(req.params.paymentId)),
);

router.get(
  `${BASE}/bills/:billId/creditable`,
  refundDesk,
  run("Lines left to refund", 200, (req) => creditNotes.creditableLines(req.params.billId)),
);

router.get(
  `${BASE}/bills/:billId/refunds`,
  refundDesk,
  run("Bill refunds", 200, async (req) => ({
    requests: await requests.listRequests({
      billId: req.params.billId,
      kind: "refund",
      newestFirst: true,
    }),
    credit_notes: await creditNotes.listCreditNotes(req.params.billId),
    reverted: await listReverted(req.params.billId),
    history: await creditHistory(req.params.billId),
  })),
);

router.get(
  `${BASE}/refunds`,
  refundDesk,
  validateQuery(billingRefundBoardQuerySchema, BILLING_DESK_LABELS),
  run("Refunds", 200, (req) =>
    refundBoard({
      from: req.query.from,
      to: req.query.to,
      q: req.query.q,
      limit: req.query.limit,
    }),
  ),
);

router.post(
  `${BASE}/refunds/preview`,
  refundDesk,
  validate(billingRefundPreviewSchema, BILLING_DESK_LABELS),
  run("Refund preview", 200, (req) => creditNotes.previewCredit(req.body.bill_id, req.body)),
);

router.post(
  `${BASE}/requests/refund`,
  refundDesk,
  validate(billingRefundRequestSchema, BILLING_DESK_LABELS),
  run("Refund request", 201, (req) => requests.createRefundRequest(req.body, ctx(req))),
);

router.get(
  `${BASE}/refund-requests/:id`,
  refundDesk,
  run("Read request", 200, (req) => requests.getRequest(req.params.id)),
);

router.get(
  `${BASE}/credit-notes/:id`,
  refundDesk,
  run("Read credit note", 200, (req) => creditNotes.readCreditNote(req.params.id)),
);

router.post(
  `${BASE}/credit-notes/:id/pay-out`,
  refundDesk,
  validate(billingPayOutSchema, BILLING_DESK_LABELS),
  run("Pay out refund", 201, (req) => payments.payOut(req.params.id, req.body, ctx(req))),
);

router.get(
  `${BASE}/credit-notes/:id/credit-note.pdf`,
  refundDesk,
  validateQuery(billingPdfQuerySchema, BILLING_DESK_LABELS),
  pdfRoute("Credit note PDF", (req) => generateCreditNotePdf(req.params.id, ctx(req))),
);

router.get(
  `${BASE}/credit-notes/:id/refund-receipt.pdf`,
  refundDesk,
  validateQuery(billingRefundReceiptQuerySchema, BILLING_DESK_LABELS),
  pdfRoute("Refund receipt PDF", (req) =>
    generateRefundReceiptPdf(req.params.id, { payment_id: req.query.payment_id }, ctx(req)),
  ),
);

router.get(
  `${BASE}/dues`,
  desk,
  validateQuery(billingDuesQuerySchema, BILLING_DESK_LABELS),
  run("Dues list", 200, (req) =>
    payments.listDues({
      patientId: req.query.patient_id,
      from: req.query.from,
      to: req.query.to,
      limit: req.query.limit,
    }),
  ),
);

router.get(
  `${BASE}/dues/today`,
  desk,
  validateQuery(billingDeskDuesQuerySchema, BILLING_DESK_LABELS),
  run("Dues today", 200, (req) =>
    duesToday(undefined, {
      all: req.query.all === "yes",
      q: req.query.q,
      show: req.query.show,
    }),
  ),
);

router.get(
  `${BASE}/patients/:patientId/pay-later`,
  desk,
  run("Pay later limit", 200, (req) => patientCredit(req.params.patientId)),
);

router.post(
  `${BASE}/patients/:patientId/pay-later/request`,
  desk,
  validate(billingCreditLimitRequestSchema, BILLING_DESK_LABELS),
  run("Pay later limit request", 201, (req) =>
    askCreditLimit(req.params.patientId, req.body, ctx(req)),
  ),
);

router.post(
  `${BASE}/master/patients/:patientId/pay-later/remove-extra`,
  master,
  validate(billingExtraLimitRemoveSchema, BILLING_DESK_LABELS),
  run("Remove extra pay later limit", 200, (req) =>
    removeExtraLimit(req.params.patientId, req.body, ctx(req)),
  ),
);

router.get(
  `${BASE}/shifts/current`,
  desk,
  run("Current shift", 200, (req) => shifts.currentShift(ctx(req))),
);

router.get(
  `${BASE}/shifts/mine`,
  desk,
  validateQuery(billingMyShiftsQuerySchema, BILLING_DESK_LABELS),
  run("My shifts", 200, (req) => shifts.listMyShifts(shiftFilters(req), ctx(req))),
);

router.post(
  `${BASE}/shifts/open`,
  desk,
  validate(billingShiftOpenSchema, BILLING_DESK_LABELS),
  run("Open shift", 201, (req) => shifts.openShift(req.body, ctx(req))),
);

router.post(
  `${BASE}/shifts/current/skip-close`,
  desk,
  validate(billingShiftSkipCloseSchema, BILLING_DESK_LABELS),
  run("Carry on without closing the shift", 200, (req) => shifts.skipEarlierClose(ctx(req))),
);

router.get(
  `${BASE}/shifts/collections`,
  desk,
  validateQuery(shiftCollectionsQuerySchema, SHIFT_COLLECTIONS_LABELS),
  run("Shift collections", 200, (req) => shiftCollections(req.query, ctx(req))),
);

router.get(
  `${BASE}/shifts/collections/export`,
  desk,
  validateQuery(shiftCollectionsQuerySchema, SHIFT_COLLECTIONS_LABELS),
  async (req, res) => {
    try {
      const file = await collectionsWorkbook(req.query, ctx(req));
      logAuditAccess(ctx(req).actorId, "billing_collections_export", {
        rows: file.count,
        filters: file.filters,
      });
      sendXlsx(res, file.buffer, file.fileName);
    } catch (e) {
      sendFailure("Collections export", res, e);
    }
  },
);

router.get(
  `${BASE}/shifts/:id/handover`,
  desk,
  run("Shift handover", 200, (req) => shiftHandover(req.params.id, ctx(req))),
);

router.post(
  `${BASE}/shifts/close`,
  desk,
  validate(billingShiftCloseSchema, BILLING_DESK_LABELS),
  run("Close shift", 200, (req) => shifts.closeCurrentShift(req.body, ctx(req))),
);

router.post(
  `${BASE}/requests/new-item`,
  desk,
  validate(billingNewItemRequestSchema, BILLING_DESK_LABELS),
  run("New item request", 201, (req) => requests.createNewItemRequest(req.body, ctx(req))),
);

router.post(
  `${BASE}/requests/repeat`,
  desk,
  validate(billingRepeatRequestSchema, BILLING_DESK_LABELS),
  run("Repeat item request", 201, (req) => requests.createRepeatRequest(req.body, ctx(req))),
);

router.get(
  `${BASE}/requests/mine`,
  desk,
  validateQuery(billingRequestListQuerySchema, BILLING_DESK_LABELS),
  run("My requests", 200, (req) => requests.listMyRequests(requestFilters(req), ctx(req))),
);

router.post(
  `${BASE}/master/test-rule`,
  master,
  validate(billingRuleTestSchema, BILLING_PRICING_LABELS),
  run("Billing rule test", 200, (req) =>
    priceBill({
      ...pricing(req),
      role: req.body.role ?? req.doctor.role,
      patient: { age: req.body.age ?? null, gender: req.body.gender ?? null },
      draftRule: req.body.draft_rule,
    }),
  ),
);

router.get(
  `${BASE}/master/requests`,
  master,
  validateQuery(billingRequestListQuerySchema, BILLING_DESK_LABELS),
  run("Request inbox", 200, (req) =>
    requests.listRequests({ ...requestFilters(req), newestFirst: true }),
  ),
);

router.get(
  `${BASE}/master/requests/search`,
  master,
  validateQuery(billingRequestSearchQuerySchema, BILLING_DESK_LABELS),
  run("Request search", 200, (req) =>
    requests.searchRequests({
      status: req.query.status,
      kind: req.query.kind,
      from: req.query.from,
      to: req.query.to,
      q: req.query.q,
      page: req.query.page,
      limit: req.query.limit,
    }),
  ),
);

router.post(
  `${BASE}/master/requests/:id/approve`,
  master,
  validate(billingRequestApproveSchema, BILLING_DESK_LABELS),
  run("Approve request", 200, (req) => requests.approveRequest(req.params.id, req.body, ctx(req))),
);

router.patch(
  `${BASE}/master/credit-notes/:id/refund-mode`,
  master,
  validate(billingRefundModeSchema, BILLING_DESK_LABELS),
  run("Change refund method", 200, (req) => changeRefundMode(req.params.id, req.body, ctx(req))),
);

router.get(
  `${BASE}/master/credit-notes/:id/payers`,
  master,
  run("Refund payers", 200, (req) => refundPayers(req.params.id)),
);

router.patch(
  `${BASE}/master/credit-notes/:id/paid-by`,
  master,
  validate(billingRefundPayerSchema, BILLING_DESK_LABELS),
  run("Change who paid back", 200, (req) => changeRefundPayer(req.params.id, req.body, ctx(req))),
);

router.post(
  `${BASE}/master/credit-notes/:id/revert`,
  master,
  validate(billingRefundRevertSchema, BILLING_DESK_LABELS),
  run("Revert credit note", 200, (req) => revertCredit(req.params.id, req.body, ctx(req))),
);

router.post(
  `${BASE}/master/requests/:id/reject`,
  master,
  validate(billingRequestRejectSchema, BILLING_DESK_LABELS),
  run("Reject request", 200, (req) => requests.rejectRequest(req.params.id, req.body, ctx(req))),
);

router.get(
  `${BASE}/master/shifts`,
  master,
  validateQuery(billingShiftListQuerySchema, BILLING_DESK_LABELS),
  run("All shifts", 200, (req) =>
    shifts.listShifts({ ...shiftFilters(req), userId: req.query.user_id }),
  ),
);

router.post(
  `${BASE}/master/shifts/:id/close`,
  master,
  validate(billingShiftAdminCloseSchema, BILLING_DESK_LABELS),
  run("Close another desk's shift", 200, (req) =>
    shifts.closeShift(req.params.id, req.body, ctx(req)),
  ),
);

export default router;

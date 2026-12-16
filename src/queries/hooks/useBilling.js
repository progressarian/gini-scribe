import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api, { API_URL } from "../../services/api";
import { billingKeys } from "./useBillingMaster";
import { pollInterval } from "./giniflowPolling";

const DESK = "/api/billing";

const DUES = billingKeys.dues().slice(0, -1);
const SHIFTS_MINE = billingKeys.myShifts().slice(0, -1);
const COUNTER_PATIENTS = ["giniflow", "reception", "billing-counter"];
const REFUND_BOARD = ["billing", "refund-board"];
const REFUND_BOARD_POLL_MS = 20 * 1000;

const read = async (url, params) => (await api.get(url, params ? { params } : undefined)).data;

const authToken = () => localStorage.getItem("gini_auth_token") || "";

export const billPdfHref = (billId) =>
  `${API_URL}${DESK}/bills/${billId}/bill.pdf?token=${encodeURIComponent(authToken())}`;

export const receiptPdfHref = (billId, paymentId) =>
  `${API_URL}${DESK}/bills/${billId}/receipt.pdf?token=${encodeURIComponent(authToken())}` +
  (paymentId ? `&payment_id=${encodeURIComponent(paymentId)}` : "");

const OPEN_RETRIES = 2;

const lostConnection = (failures, error) => failures < OPEN_RETRIES && !error?.response;

function useVisitMutation(mutationFn, options = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    ...options,
    onSuccess: (_bill, variables) => {
      queryClient.invalidateQueries({ queryKey: billingKeys.visitBills(variables?.visitId) });
      queryClient.invalidateQueries({ queryKey: billingKeys.visitNotPriced(variables?.visitId) });
      queryClient.invalidateQueries({ queryKey: billingKeys.visitNotBilled(variables?.visitId) });
      queryClient.invalidateQueries({ queryKey: billingKeys.visitRepeats(variables?.visitId) });
      queryClient.invalidateQueries({ queryKey: billingKeys.visitTestsDue(variables?.visitId) });
      queryClient.invalidateQueries({ queryKey: billingKeys.visitOrdered(variables?.visitId) });
      queryClient.invalidateQueries({ queryKey: COUNTER_PATIENTS });
    },
  });
}

export function useCounterPatients(q = "", { enabled = true, date = "" } = {}) {
  const params = { ...(q ? { q } : {}), ...(date ? { date } : {}) };
  return useQuery({
    queryKey: [...COUNTER_PATIENTS, q, date || "today"],
    queryFn: () =>
      read(`${DESK}/counter/patients`, Object.keys(params).length ? params : undefined),
    enabled,
    refetchInterval: date ? false : pollInterval,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
  });
}

export function useVisitBills(visitId) {
  return useQuery({
    queryKey: billingKeys.visitBills(visitId),
    queryFn: () => read(`${DESK}/visits/${visitId}/bills`),
    enabled: !!visitId,
    refetchInterval: 15 * 1000,
  });
}

export function useVisitNotPriced(visitId) {
  return useQuery({
    queryKey: billingKeys.visitNotPriced(visitId),
    queryFn: () => read(`${DESK}/visits/${visitId}/not-priced`),
    enabled: !!visitId,
  });
}

export function useVisitNotBilled(visitId) {
  return useQuery({
    queryKey: billingKeys.visitNotBilled(visitId),
    queryFn: () => read(`${DESK}/visits/${visitId}/not-billed`),
    enabled: !!visitId,
    refetchInterval: 15 * 1000,
  });
}

export function useVisitTestsDue(visitId, lineSignature = "") {
  return useQuery({
    queryKey: [...billingKeys.visitTestsDue(visitId), lineSignature],
    queryFn: () => read(`${DESK}/visits/${visitId}/tests-due`),
    enabled: !!visitId,
    staleTime: 60 * 1000,
    placeholderData: (previous) => previous,
  });
}

export function useVisitRepeatRequests(visitId) {
  return useQuery({
    queryKey: billingKeys.visitRepeats(visitId),
    queryFn: () => read(`${DESK}/visits/${visitId}/repeat-requests`),
    enabled: !!visitId,
    refetchInterval: 15 * 1000,
  });
}

export function useVisitOrderedTests(visitId) {
  return useQuery({
    queryKey: billingKeys.visitOrdered(visitId),
    queryFn: () => read(`${DESK}/visits/${visitId}/ordered-tests`),
    enabled: !!visitId,
    refetchInterval: 15 * 1000,
  });
}

export function useOpenDraft() {
  return useVisitMutation(
    async ({ visitId }) => (await api.post(`${DESK}/visits/${visitId}/bills`, {})).data,
    { retry: lostConnection, retryDelay: 1000 },
  );
}

const consultantChangeKey = (visitId) => ["billing", "consultant-change", visitId];

export function useConsultantChange(visitId) {
  return useQuery({
    queryKey: consultantChangeKey(visitId),
    queryFn: () => read(`${DESK}/visits/${visitId}/consultant-change`),
    enabled: !!visitId,
    refetchInterval: 15 * 1000,
  });
}

const CONSULTANT_CHANGES = ["billing", "consultant-changes"];

export function useConsultantChanges({ enabled = true } = {}) {
  return useQuery({
    queryKey: CONSULTANT_CHANGES,
    queryFn: () => read(`${DESK}/consultant-changes`),
    enabled,
    refetchInterval: REFUND_BOARD_POLL_MS,
    refetchIntervalInBackground: false,
  });
}

function useConsultantChangeMutation(mutationFn) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: (_data, _error, variables) => {
      queryClient.invalidateQueries({ queryKey: consultantChangeKey(variables?.visitId) });
      queryClient.invalidateQueries({ queryKey: CONSULTANT_CHANGES });
      queryClient.invalidateQueries({ queryKey: billingKeys.visitBills(variables?.visitId) });
      queryClient.invalidateQueries({ queryKey: ["billing", "deposit"] });
      queryClient.invalidateQueries({ queryKey: ["billing", "requests"] });
      queryClient.invalidateQueries({ queryKey: COUNTER_PATIENTS });
    },
  });
}

export function useConfirmConsultantChange() {
  return useConsultantChangeMutation(
    async ({ changeId, visitId: _visitId, ...body }) =>
      (await api.post(`${DESK}/consultant-changes/${changeId}/confirm`, body)).data,
  );
}

export function useDismissConsultantChange() {
  return useConsultantChangeMutation(
    async ({ changeId, visitId: _visitId, ...body }) =>
      (await api.post(`${DESK}/consultant-changes/${changeId}/dismiss`, body)).data,
  );
}

export function useRereadBill() {
  return useMutation({ mutationFn: async ({ billId }) => read(`${DESK}/bills/${billId}`) });
}

export function useSetBillCategory() {
  return useVisitMutation(
    async ({ billId, visitId, ...body }) =>
      (await api.patch(`${DESK}/bills/${billId}/category`, body)).data,
  );
}

export function useBillConsultants(billId, { enabled = true } = {}) {
  return useQuery({
    queryKey: [...billingKeys.bill(billId), "consultants"],
    queryFn: () => read(`${DESK}/bills/${billId}/consultants`),
    enabled: !!billId && enabled,
  });
}

export function useSetBillConsultant() {
  return useVisitMutation(
    async ({ billId, consultantId }) =>
      (await api.patch(`${DESK}/bills/${billId}/consultant`, { consultant_id: consultantId })).data,
  );
}

export function useChangeLineQuantity() {
  return useVisitMutation(
    async ({ billId, lineId, quantity }) =>
      (await api.patch(`${DESK}/bills/${billId}/lines/${lineId}`, { quantity })).data,
  );
}

export function useRemoveBillLine() {
  return useVisitMutation(
    async ({ billId, lineId, reason, cancel_reason }) =>
      (await api.post(`${DESK}/bills/${billId}/lines/${lineId}/remove`, { reason, cancel_reason }))
        .data,
  );
}

export function useRemoveBillPackage() {
  return useVisitMutation(
    async ({ billId, packageItemId, reason }) =>
      (await api.post(`${DESK}/bills/${billId}/packages/${packageItemId}/remove`, { reason })).data,
  );
}

export function useSetPackageDiscount() {
  return useVisitMutation(
    async ({ billId, packageItemId, kind, value, reason }) =>
      (
        await api.post(`${DESK}/bills/${billId}/packages/${packageItemId}/discount`, {
          kind,
          value,
          reason,
        })
      ).data,
  );
}

export function usePatientSchemeList() {
  return useQuery({
    queryKey: ["patient-schemes"],
    queryFn: () => read("/api/patient-schemes"),
    staleTime: 10 * 60 * 1000,
  });
}

export function useDeskSettings({ enabled = true } = {}) {
  return useQuery({
    queryKey: billingKeys.deskSettings(),
    queryFn: () => read(`${DESK}/desk-settings`),
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}

export const ITEM_SEARCH_MIN = 2;
export const ITEM_SEARCH_LIMIT = 20;

export function useItemSearch(q, visitId, category, { enabled = true } = {}) {
  return useQuery({
    queryKey: [...billingKeys.deskItems(q), visitId ?? null, category ?? null],
    queryFn: () =>
      read(`${DESK}/items/search`, {
        q,
        limit: ITEM_SEARCH_LIMIT,
        ...(visitId ? { visit_id: visitId } : {}),
        ...(category ? { category } : {}),
      }),
    enabled: enabled && (q.length === 0 || q.length >= ITEM_SEARCH_MIN),
    staleTime: 60 * 1000,
  });
}

export function useConsultationSuggestion(billId, version, { enabled = true } = {}) {
  return useQuery({
    queryKey: [...billingKeys.bill(billId), "consultation-suggestion", version ?? 0],
    queryFn: () => read(`${DESK}/consultation-suggestion`, { bill_id: billId }),
    enabled: !!billId && enabled,
  });
}

export function useLabCaseTests(billId, version, { enabled = true } = {}) {
  return useQuery({
    queryKey: [...billingKeys.bill(billId), "lab-case-tests", version ?? 0],
    queryFn: () => read(`${DESK}/lab-case-tests`, { bill_id: billId }),
    enabled: !!billId && enabled,
    refetchInterval: 60 * 1000,
    refetchIntervalInBackground: false,
  });
}

export function useHealthrayBillLines(billId, version, { enabled = true } = {}) {
  return useQuery({
    queryKey: [...billingKeys.bill(billId), "healthray-bill-lines", version ?? 0],
    queryFn: () => read(`${DESK}/healthray-bill-lines`, { bill_id: billId }),
    enabled: !!billId && enabled,
    refetchInterval: 60 * 1000,
    refetchIntervalInBackground: false,
  });
}

const scannedLinesKey = (billId, version) => [
  ...billingKeys.bill(billId),
  "scanned-bill-lines",
  version ?? 0,
];

export function useScannedBillLines(billId, version, { enabled = true } = {}) {
  return useQuery({
    queryKey: scannedLinesKey(billId, version),
    queryFn: () => read(`${DESK}/scanned-bill-lines`, { bill_id: billId }),
    enabled: !!billId && enabled,
  });
}

export function useScanBillReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ billId, base64, mediaType, fileName, signal }) =>
      (
        await api.post(
          `${DESK}/bills/${billId}/scanned-reports`,
          { base64, mediaType, fileName },
          { signal },
        )
      ).data,
    onSuccess: (data, { billId, version }) => {
      queryClient.setQueryData(scannedLinesKey(billId, version), data);
    },
  });
}

export function useDeleteScannedReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ documentId }) =>
      (await api.delete(`${DESK}/scanned-reports/${documentId}`)).data,
    onSuccess: (_data, { billId }) => {
      queryClient.invalidateQueries({
        queryKey: [...billingKeys.bill(billId), "scanned-bill-lines"],
      });
    },
  });
}

export const scannedReportHref = (documentId) =>
  `${API_URL}${DESK}/scanned-reports/${documentId}/file?token=${encodeURIComponent(authToken())}`;

export function useSuggestedCodes(billId, version, { enabled = true } = {}) {
  return useQuery({
    queryKey: [...billingKeys.bill(billId), "suggested-codes", version ?? 0],
    queryFn: () => read(`${DESK}/suggested-codes`, { bill_id: billId }),
    enabled: !!billId && enabled,
    staleTime: 30 * 1000,
  });
}

export function usePaidAtReception(visitId, version) {
  return useQuery({
    queryKey: [...billingKeys.visitBills(visitId), "paid-at-reception", version ?? 0],
    queryFn: () => read(`${DESK}/paid-at-reception`, { visit_id: visitId }),
    enabled: !!visitId,
    refetchInterval: 15 * 1000,
    refetchIntervalInBackground: false,
  });
}

export function useAddLabCaseTests() {
  return useVisitMutation(
    async ({ billId, itemIds }) =>
      (await api.post(`${DESK}/bills/${billId}/lab-case-lines`, { item_ids: itemIds })).data,
  );
}

export function useAddBillLine() {
  return useVisitMutation(
    async ({ billId, visitId, ...body }) =>
      (await api.post(`${DESK}/bills/${billId}/lines`, body)).data,
  );
}

export function useSetLinePrice() {
  return useVisitMutation(
    async ({ billId, lineId, agreed_rate, reason }) =>
      (await api.post(`${DESK}/bills/${billId}/lines/${lineId}/price`, { agreed_rate, reason }))
        .data,
  );
}

export function useSetLineDiscount() {
  return useVisitMutation(
    async ({ billId, lineId, kind, value, reason }) =>
      (await api.post(`${DESK}/bills/${billId}/lines/${lineId}/discount`, { kind, value, reason }))
        .data,
  );
}

export function useSetBillDiscount() {
  return useVisitMutation(
    async ({ billId, kind, value, reason }) =>
      (await api.post(`${DESK}/bills/${billId}/discount`, { kind, value, reason })).data,
  );
}

export function useAddCode() {
  return useVisitMutation(
    async ({ billId, code }) => (await api.post(`${DESK}/bills/${billId}/codes`, { code })).data,
  );
}

export function useRemoveCode() {
  return useVisitMutation(
    async ({ billId, code }) =>
      (await api.delete(`${DESK}/bills/${billId}/codes/${encodeURIComponent(code)}`)).data,
  );
}

export function useFinaliseBill() {
  return useVisitMutation(
    async ({ billId, visitId, ...body }) =>
      (await api.post(`${DESK}/bills/${billId}/finalise`, body)).data,
  );
}

export function usePayAndFinalise() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ billId, visitId, ...body }) =>
      (await api.post(`${DESK}/bills/${billId}/pay-and-finalise`, body)).data,
    onSettled: (_bill, _error, variables) => {
      queryClient.invalidateQueries({ queryKey: billingKeys.visitBills(variables?.visitId) });
      queryClient.invalidateQueries({ queryKey: billingKeys.billPayments(variables?.billId) });
      queryClient.invalidateQueries({ queryKey: billingKeys.currentShift() });
      queryClient.invalidateQueries({ queryKey: DUES });
      queryClient.invalidateQueries({ queryKey: COUNTER_PATIENTS });
      queryClient.invalidateQueries({ queryKey: ["billing", "deposit"] });
    },
  });
}

export function useCancelBill() {
  return useVisitMutation(
    async ({ billId, reason }) =>
      (await api.post(`${DESK}/bills/${billId}/cancel`, { reason })).data,
  );
}

export function useDeleteDraft() {
  return useVisitMutation(
    async ({ billId, reason }) =>
      (await api.post(`${DESK}/bills/${billId}/delete-draft`, { reason })).data,
  );
}

export function useSaveDraft() {
  return useVisitMutation(
    async ({ billId }) => (await api.post(`${DESK}/bills/${billId}/save-draft`, {})).data,
  );
}

export function useDiscardDraft() {
  return useVisitMutation(
    async ({ billId }) => (await api.post(`${DESK}/bills/${billId}/discard-draft`, {})).data,
  );
}

export function useStartBillEdit() {
  return useVisitMutation(
    async ({ billId, version }) =>
      (await api.post(`${DESK}/bills/${billId}/edit/start`, { version })).data,
  );
}

export function useBillEditPreview(billId, version, { enabled = true } = {}) {
  return useQuery({
    queryKey: ["billing", "bills", billId, "edit-preview", version],
    queryFn: () => read(`${DESK}/bills/${billId}/edit/preview`),
    enabled: Boolean(billId) && enabled,
  });
}

export function useSaveBillEdit() {
  return useVisitMutation(
    async ({ billId, version, reason }) =>
      (await api.post(`${DESK}/bills/${billId}/edit/save`, { version, reason })).data,
  );
}

export function useDiscardBillEdit() {
  return useVisitMutation(
    async ({ billId, version }) =>
      (await api.post(`${DESK}/bills/${billId}/edit/discard`, { version })).data,
  );
}

export const depositKey = (patientId) => ["billing", "deposit", patientId];

export function useDeposit(patientId) {
  return useQuery({
    queryKey: depositKey(patientId),
    queryFn: () => read(`${DESK}/patients/${patientId}/deposit`),
    enabled: Boolean(patientId),
  });
}

export function useReceiveDeposit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ patientId, ...body }) =>
      (await api.post(`${DESK}/patients/${patientId}/deposit`, body)).data,
    onSettled: (_result, _error, variables) => {
      queryClient.invalidateQueries({ queryKey: depositKey(variables?.patientId) });
      queryClient.invalidateQueries({ queryKey: billingKeys.currentShift() });
    },
  });
}

function useDepositMove(send) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["billing", "deposit"] });
      queryClient.invalidateQueries({ queryKey: billingKeys.currentShift() });
      queryClient.invalidateQueries({ queryKey: REFUND_BOARD });
      queryClient.invalidateQueries({ queryKey: billingKeys.all });
    },
  });
}

export function useDepositPatientSearch(q) {
  const term = (q || "").trim();
  return useQuery({
    queryKey: ["billing", "deposit-patient-search", term],
    queryFn: async () =>
      (await api.get("/api/patients", { params: { q: term, limit: 8 } })).data?.data ?? [],
    enabled: term.length >= 2,
    staleTime: 30_000,
  });
}

export function useUploadDepositConsent() {
  return useMutation({
    mutationFn: async ({ patientId, ...body }) =>
      (await api.post(`${DESK}/patients/${patientId}/deposit/consent`, body)).data,
  });
}

export function useTransferDeposit() {
  return useDepositMove(
    async ({ patientId, ...body }) =>
      (await api.post(`${DESK}/patients/${patientId}/deposit/transfer`, body)).data,
  );
}

export function useTransferDepositToIpd() {
  return useDepositMove(
    async ({ patientId, ...body }) =>
      (await api.post(`${DESK}/patients/${patientId}/deposit/ipd`, body)).data,
  );
}

export function useRequestDepositRefund() {
  return useDepositMove(
    async ({ patientId, ...body }) =>
      (await api.post(`${DESK}/patients/${patientId}/deposit/refund-request`, body)).data,
  );
}

export function usePayOutDepositRefund() {
  return useDepositMove(
    async ({ requestId, ...body }) =>
      (await api.post(`${DESK}/deposit-refunds/${requestId}/pay-out`, body)).data,
  );
}

export function useVoidDeposit() {
  return useDepositMove(
    async ({ entryId, ...body }) =>
      (await api.post(`${DESK}/deposit-entries/${entryId}/void`, body)).data,
  );
}

export const depositSlipPdfHref = (entryId) =>
  `${API_URL}${DESK}/deposit-entries/${entryId}/slip.pdf?token=${encodeURIComponent(authToken())}`;

export const depositConsentHref = (documentId) =>
  `${API_URL}${DESK}/deposit-consents/${documentId}/file?token=${encodeURIComponent(authToken())}`;

export function useTakePayments() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ billId, version, payments }) => {
      await api.post(`${DESK}/bills/${billId}/payments`, { version, payments });
      try {
        return await read(`${DESK}/bills/${billId}`);
      } catch (e) {
        e.paymentTaken = true;
        throw e;
      }
    },
    onSettled: (_bill, _error, variables) => {
      queryClient.invalidateQueries({ queryKey: billingKeys.visitBills(variables?.visitId) });
      queryClient.invalidateQueries({ queryKey: billingKeys.billPayments(variables?.billId) });
      queryClient.invalidateQueries({ queryKey: billingKeys.currentShift() });
      queryClient.invalidateQueries({ queryKey: DUES });
      queryClient.invalidateQueries({ queryKey: COUNTER_PATIENTS });
      queryClient.invalidateQueries({ queryKey: ["billing", "deposit"] });
    },
  });
}

export function useClearInHealthray() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ billId, version, mode, reference, upiApp, splits }) => {
      await api.post(
        `${DESK}/bills/${billId}/clear-healthray`,
        splits?.length
          ? {
              version,
              splits: splits.map((split) => ({
                paid_via: split.mode,
                amount: split.amount,
                reference: split.reference,
                upi_app: split.upiApp,
              })),
            }
          : { version, paid_via: mode, reference, upi_app: upiApp },
      );
      try {
        return await read(`${DESK}/bills/${billId}`);
      } catch (e) {
        e.paymentTaken = true;
        throw e;
      }
    },
    onSettled: (_bill, _error, variables) => {
      queryClient.invalidateQueries({ queryKey: billingKeys.visitBills(variables?.visitId) });
      queryClient.invalidateQueries({ queryKey: billingKeys.billPayments(variables?.billId) });
      queryClient.invalidateQueries({ queryKey: DUES });
      queryClient.invalidateQueries({ queryKey: COUNTER_PATIENTS });
    },
  });
}

export function useBillPayments(billId) {
  return useQuery({
    queryKey: billingKeys.billPayments(billId),
    queryFn: () => read(`${DESK}/bills/${billId}/payments`),
    enabled: !!billId,
  });
}

export function useCorrectPaymentMode() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ paymentId, mode, reference, upiApp, reason }) =>
      (
        await api.patch(`${DESK}/payments/${paymentId}/mode`, {
          mode,
          reference,
          ...(upiApp ? { upi_app: upiApp } : {}),
          reason,
        })
      ).data,
    onSuccess: (_payment, variables) => {
      queryClient.invalidateQueries({ queryKey: billingKeys.billPayments(variables?.billId) });
      queryClient.invalidateQueries({ queryKey: billingKeys.visitBills(variables?.visitId) });
      queryClient.invalidateQueries({ queryKey: billingKeys.currentShift() });
      queryClient.invalidateQueries({ queryKey: SHIFTS_MINE });
    },
  });
}

export function useDues(filters) {
  return useQuery({
    queryKey: billingKeys.dues(filters),
    queryFn: () => read(`${DESK}/dues`, filters),
  });
}

export function useDuesToday() {
  return useQuery({
    queryKey: [...DUES, "today"],
    queryFn: () => read(`${DESK}/dues/today`),
  });
}

export function usePatientDues(patientId) {
  return useQuery({
    queryKey: billingKeys.dues({ patient_id: patientId }),
    queryFn: () => read(`${DESK}/dues`, { patient_id: patientId }),
    enabled: !!patientId,
  });
}

export function useMyShifts(filters) {
  return useQuery({
    queryKey: billingKeys.myShifts(filters),
    queryFn: () => read(`${DESK}/shifts/mine`, filters),
  });
}

export function useCurrentShift({ enabled = true } = {}) {
  return useQuery({
    queryKey: billingKeys.currentShift(),
    queryFn: () => read(`${DESK}/shifts/current`),
    enabled,
  });
}

function useShiftMutation(mutationFn) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: billingKeys.currentShift() }),
        queryClient.invalidateQueries({ queryKey: SHIFTS_MINE }),
      ]),
  });
}

export function useOpenShift() {
  return useShiftMutation(async (body) => (await api.post(`${DESK}/shifts/open`, body ?? {})).data);
}

export function useSkipShiftClose() {
  return useShiftMutation(
    async () => (await api.post(`${DESK}/shifts/current/skip-close`, {})).data,
  );
}

export function useCloseShift() {
  return useShiftMutation(async (body) => (await api.post(`${DESK}/shifts/close`, body)).data);
}

export function useMyRequests(visitId) {
  return useQuery({
    queryKey: billingKeys.myRequests({ visitId: visitId || "any" }),
    queryFn: () => read(`${DESK}/requests/mine`),
    refetchInterval: 15 * 1000,
  });
}

function useRequestMutation(mutationFn) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["billing", "requests", "mine"] }),
  });
}

export function useNewItemRequest() {
  return useRequestMutation(
    async (body) => (await api.post(`${DESK}/requests/new-item`, body)).data,
  );
}

export function useRepeatRequest() {
  return useRequestMutation(async (body) => (await api.post(`${DESK}/requests/repeat`, body)).data);
}

export const creditNotePdfHref = (creditNoteId) =>
  `${API_URL}${DESK}/credit-notes/${creditNoteId}/credit-note.pdf?token=${encodeURIComponent(authToken())}`;

export const depositReceiptPdfHref = (paymentId) =>
  `${API_URL}${DESK}/deposit-receipts/${paymentId}/receipt.pdf?token=${encodeURIComponent(authToken())}`;

export const refundReceiptPdfHref = (creditNoteId) =>
  `${API_URL}${DESK}/credit-notes/${creditNoteId}/refund-receipt.pdf?token=${encodeURIComponent(authToken())}`;

const refundsKey = (billId) => [...billingKeys.bill(billId), "refunds"];

export function useCreditableLines(billId, { enabled = true } = {}) {
  return useQuery({
    queryKey: [...billingKeys.bill(billId), "creditable"],
    queryFn: () => read(`${DESK}/bills/${billId}/creditable`),
    enabled: !!billId && enabled,
  });
}

export function useRefundPreview(body, { enabled = true } = {}) {
  return useQuery({
    queryKey: [...billingKeys.bill(body?.bill_id), "refund-preview", body],
    queryFn: async () => (await api.post(`${DESK}/refunds/preview`, body)).data,
    enabled: !!body?.bill_id && enabled,
    retry: false,
    placeholderData: (prev) => prev,
  });
}

export function useBillRefunds(billId, { enabled = true } = {}) {
  return useQuery({
    queryKey: refundsKey(billId),
    queryFn: () => read(`${DESK}/bills/${billId}/refunds`),
    enabled: !!billId && enabled,
    refetchInterval: 15 * 1000,
    refetchIntervalInBackground: false,
  });
}

function useRefundMutation(mutationFn) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: (_data, _error, variables) => {
      queryClient.invalidateQueries({ queryKey: refundsKey(variables?.billId) });
      queryClient.invalidateQueries({ queryKey: billingKeys.visitBills(variables?.visitId) });
      queryClient.invalidateQueries({ queryKey: billingKeys.currentShift() });
      queryClient.invalidateQueries({ queryKey: DUES });
      queryClient.invalidateQueries({ queryKey: COUNTER_PATIENTS });
      queryClient.invalidateQueries({ queryKey: ["billing", "requests"] });
      queryClient.invalidateQueries({ queryKey: REFUND_BOARD });
    },
  });
}

export function usePreviewFinalDiscount() {
  return useMutation({
    mutationFn: async ({ billId, visitId: _visitId, ...body }) =>
      (await api.post(`${DESK}/bills/${billId}/final-discount/preview`, body)).data,
  });
}

export function useDiscountFinalBill() {
  return useRefundMutation(
    async ({ billId, visitId, ...body }) =>
      (await api.post(`${DESK}/bills/${billId}/final-discount`, body)).data,
  );
}

export function useRefundBoard(filters = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: [...REFUND_BOARD, filters],
    queryFn: () => read(`${DESK}/refunds`, filters),
    enabled,
    refetchInterval: REFUND_BOARD_POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    placeholderData: (prev) => prev,
  });
}

export function useRefundRequest() {
  return useRefundMutation(
    async ({ billId, visitId, ...body }) =>
      (await api.post(`${DESK}/requests/refund`, { bill_id: billId, ...body })).data,
  );
}

export function usePayOut() {
  return useRefundMutation(
    async ({ creditNoteId, version, payments }) =>
      (await api.post(`${DESK}/credit-notes/${creditNoteId}/pay-out`, { version, payments })).data,
  );
}

const MEMBERSHIPS = ["billing", "memberships"];

function useMembershipMutation(mutationFn) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (_result, variables) => {
      queryClient.invalidateQueries({ queryKey: MEMBERSHIPS });
      if (variables?.visitId) {
        queryClient.invalidateQueries({ queryKey: billingKeys.visitBills(variables.visitId) });
        queryClient.invalidateQueries({ queryKey: COUNTER_PATIENTS });
      }
    },
  });
}

export function usePlansOnSale({ enabled = true } = {}) {
  return useQuery({
    queryKey: [...MEMBERSHIPS, "plans"],
    queryFn: () => read(`${DESK}/memberships/plans`),
    enabled,
    staleTime: 60_000,
  });
}

export function useMembershipSearch(q) {
  const text = q.trim();
  return useQuery({
    queryKey: [...MEMBERSHIPS, "search", text],
    queryFn: () => read(`${DESK}/memberships/search`, { q: text }),
    enabled: text.length >= 2,
    placeholderData: (prev) => prev,
  });
}

export function useMembershipRegister(filters) {
  const params = Object.fromEntries(
    Object.entries(filters ?? {}).filter(([, value]) => value !== "" && value !== null),
  );
  return useQuery({
    queryKey: [...MEMBERSHIPS, "register", params],
    queryFn: () => read(`${DESK}/membership-register`, params),
    placeholderData: (prev) => prev,
  });
}

export function usePatientMemberships(patientId, stamp = null) {
  return useQuery({
    queryKey: [...MEMBERSHIPS, "patient", patientId, stamp],
    queryFn: () => read(`${DESK}/patients/${patientId}/memberships`),
    enabled: Boolean(patientId),
  });
}

export function useMembershipCard(cardId, stamp = null) {
  return useQuery({
    queryKey: [...MEMBERSHIPS, "card", cardId, stamp],
    queryFn: () => read(`${DESK}/memberships/${cardId}`),
    enabled: Boolean(cardId),
  });
}

export function useApplyMembershipCard() {
  return useMembershipMutation(
    async ({ billId, cardId }) =>
      (await api.put(`${DESK}/bills/${billId}/membership`, { card_id: cardId })).data,
  );
}

export function useUseDietitianVisit() {
  return useMembershipMutation(
    async ({ cardId, patientId, note }) =>
      (
        await api.post(`${DESK}/memberships/${cardId}/dietitian`, {
          patient_id: patientId,
          note,
        })
      ).data,
  );
}

export function useReverseCardUse() {
  return useMembershipMutation(
    async ({ useId, reason }) =>
      (await api.post(`${DESK}/memberships/uses/${useId}/reverse`, { reason })).data,
  );
}

export function useEditMembershipCard() {
  return useMembershipMutation(
    async ({ cardId, ...body }) => (await api.patch(`${DESK}/memberships/${cardId}`, body)).data,
  );
}

export function useAddMembershipCard() {
  return useMembershipMutation(async (body) => (await api.post(`${DESK}/memberships`, body)).data);
}

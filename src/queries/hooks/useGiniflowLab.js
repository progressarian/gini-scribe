import { HOME_COLLECTION_LOAD_KEY } from "./useHomeCollectionLoad";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api, { API_URL } from "../../services/api";
import { pollInterval } from "./giniflowPolling";

const base64Of = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new Error("Could not read that file"));
    reader.readAsDataURL(file);
  });

export function useLabQueue(date, q = "", group = "all", room = null) {
  const search = q.trim().length >= 2 ? q.trim() : "";
  return useQuery({
    queryKey: ["giniflow", "lab", "queue", date || "today", search, group, room || "all"],
    queryFn: async () =>
      (
        await api.get("/api/giniflow/stations/lab/queue", {
          params: {
            ...(date ? { date } : {}),
            ...(search ? { q: search } : {}),
            ...(group && group !== "all" ? { group } : {}),
            ...(room ? { room } : {}),
          },
        })
      ).data,
    refetchInterval: pollInterval,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
  });
}

export function useOutsidePendingCount() {
  return useQuery({
    queryKey: ["giniflow", "lab", "outside-pending", "count"],
    queryFn: async () => (await api.get("/api/giniflow/stations/lab/outside-pending/count")).data,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
  });
}

export function useOutsidePending({ q = "", status = "all", from = "", to = "", page = 1 } = {}) {
  const search = q.trim().length >= 2 ? q.trim() : "";
  const params = {
    ...(search ? { q: search } : {}),
    ...(status !== "all" ? { status } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(page > 1 ? { page: String(page) } : {}),
  };
  return useQuery({
    queryKey: ["giniflow", "lab", "outside-pending", params],
    queryFn: async () =>
      (await api.get("/api/giniflow/stations/lab/outside-pending", { params })).data,
    refetchInterval: pollInterval,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
  });
}

export function useRemoveOutsideEntry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ kind, ref, reason }) =>
      (
        await api.post("/api/giniflow/stations/lab/outside-pending/remove", {
          kind,
          ref,
          reason,
        })
      ).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow", "lab"] });
      queryClient.invalidateQueries({ queryKey: ["giniflow", "board"] });
    },
  });
}

const refreshGiniflow = (queryClient) => queryClient.invalidateQueries({ queryKey: ["giniflow"] });

export function useSwitchLabRoute() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body) =>
      (await api.post("/api/giniflow/stations/lab/route", body, { silentError: true })).data,
    onSuccess: () => refreshGiniflow(queryClient),
  });
}

export function useSplitLabOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ orderId, ...body }) =>
      (
        await api.post(`/api/giniflow/stations/lab/${orderId}/split`, body, {
          silentError: true,
        })
      ).data,
    onSuccess: () => refreshGiniflow(queryClient),
  });
}

export function useMarkOrderSentOutside() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ orderId }) =>
      (await api.post(`/api/giniflow/stations/lab/${orderId}/outside-sent`, {})).data,
    onSuccess: () => refreshGiniflow(queryClient),
  });
}

const attachmentsPath = ({ kind, ref }) =>
  `/api/giniflow/stations/lab/attachments/${kind}/${encodeURIComponent(ref)}`;

const fetchAttachments = async ({ kind, ref }) =>
  (await api.get(attachmentsPath({ kind, ref }), { silentError: true })).data;

const newestFirst = (reports) =>
  [...reports].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

const timeOf = (at) => new Date(at).getTime();

const isIssuedCurrent = ({ issued, valuesAt }) =>
  !!issued && !!valuesAt && timeOf(issued.uploadedAt) >= timeOf(valuesAt);

const enteredReport = (target, found) =>
  isIssuedCurrent(found)
    ? {
        target,
        file: null,
        at: found.issued.uploadedAt,
        title: found.issued.title,
        docId: found.issued.docId,
      }
    : { target, file: null, at: found.valuesAt };

const printableReports = (target, found) => [
  ...found.sides
    .flatMap(({ files }) => files)
    .map((file) => ({ target, file, at: file.uploadedAt })),
  ...(found.valuesAt ? [enteredReport(target, found)] : []),
];

const savedReports = (target, found) => {
  const issuedAt = found.issued ? timeOf(found.issued.uploadedAt) : null;
  return found.savedCopies
    .map((file) => ({
      target,
      file,
      at: file.uploadedAt,
      saved: true,
      earlier: issuedAt !== null && timeOf(file.uploadedAt) < issuedAt,
    }))
    .filter((copy) => copy.earlier || !isIssuedCurrent(found));
};

const reportsOf = async (targets, pick) => {
  const lists = await Promise.all(
    targets.map(async (target) => pick(target, await fetchAttachments(target))),
  );
  return newestFirst(lists.flat());
};

export const useLatestLabReport = () =>
  useMutation({
    mutationFn: async (targets) => (await reportsOf(targets, printableReports))[0] ?? null,
  });

export const useAllLabReports = (targets) =>
  useQuery({
    queryKey: ["giniflow", "lab", "all-reports", targets],
    queryFn: () =>
      reportsOf(targets, (target, found) => [
        ...printableReports(target, found),
        ...savedReports(target, found),
      ]),
  });

export function useLabAttachments({ kind, ref }) {
  return useQuery({
    queryKey: ["giniflow", "lab", "attachments", kind, ref],
    queryFn: () => fetchAttachments({ kind, ref }),
  });
}

export function useAddLabAttachments() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ kind, ref, side, files, onProgress }) => {
      const failed = [];
      for (const [index, file] of files.entries()) {
        onProgress?.(index + 1);
        try {
          await api.post(
            attachmentsPath({ kind, ref }),
            {
              side,
              base64: await base64Of(file),
              fileName: file.name,
              mediaType: file.type || "application/pdf",
            },
            { silentError: true },
          );
        } catch (e) {
          failed.push({ file, message: e?.response?.data?.error || "Upload failed" });
        }
      }
      return { added: files.length - failed.length, failed };
    },
    onSettled: () => refreshGiniflow(queryClient),
  });
}

export function useReplaceLabAttachment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ kind, ref, docId, file }) =>
      (
        await api.put(
          `${attachmentsPath({ kind, ref })}/${docId}`,
          {
            base64: await base64Of(file),
            fileName: file.name,
            mediaType: file.type || "application/pdf",
          },
          { silentError: true },
        )
      ).data,
    onSettled: () => refreshGiniflow(queryClient),
  });
}

export function useRemoveLabAttachment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ kind, ref, docId, reason }) =>
      (
        await api.delete(`${attachmentsPath({ kind, ref })}/${docId}`, {
          data: { reason },
          silentError: true,
        })
      ).data,
    onSettled: () => refreshGiniflow(queryClient),
  });
}

// Uploading is one call: the file is stored and the order advanced together, so
// a report can never sit in storage with the MO still waiting.
export function useUploadReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      orderId,
      file,
      confirmAdditional = false,
      outside = false,
      replace = false,
    }) => {
      const base64 = await base64Of(file);
      return (
        await api.post(
          `/api/giniflow/stations/lab/${orderId}/${outside ? "outside-report" : "report"}`,
          {
            base64,
            confirmAdditional,
            ...(replace ? { replace: true } : {}),
            fileName: file.name,
            mediaType: file.type || "application/pdf",
          },
        )
      ).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow", "lab"] });
      queryClient.invalidateQueries({ queryKey: ["giniflow", "board"] });
    },
  });
}

// Results typed in rather than scanned (32-LAB-TYPED-RESULTS-PLAN.md). The rows
// go to lab_results, so nothing else needs a hook to read them — the Labs tab,
// the trends and the patient app already do.
// One form serves both halves of the lab station, so one pair of hooks addresses
// both: a Gini order by id, a hospital case by case number.
const resultsPath = ({ orderId, caseNo } = {}) =>
  caseNo
    ? `/api/giniflow/lab/case/${encodeURIComponent(caseNo)}/results`
    : `/api/giniflow/lab/${orderId}/results`;

export const labReportHref = (target) =>
  `${API_URL}${resultsPath(target)}/report.pdf?token=${encodeURIComponent(
    localStorage.getItem("gini_auth_token") || "",
  )}`;

export const useLabReportPrint = (target, bodyKey, { enabled, signed }) =>
  useQuery({
    queryKey: ["lab-report-print", resultsKey(target), bodyKey, signed],
    queryFn: async () =>
      (
        await api.post(`${resultsPath(target)}/print.pdf`, JSON.parse(bodyKey), {
          responseType: "blob",
          silentError: true,
        })
      ).data,
    placeholderData: keepPreviousData,
    enabled,
    staleTime: 0,
    gcTime: 0,
  });

const resultsKey = ({ orderId, caseNo } = {}) => (caseNo ? `case:${caseNo}` : orderId);

export function useLabResults(target) {
  const key = resultsKey(target);
  return useQuery({
    queryKey: ["giniflow", "lab", "results", key],
    queryFn: async () => (await api.get(resultsPath(target), { silentError: true })).data,
    enabled: !!key,
    staleTime: 5 * 60_000,
  });
}

export function useTestNameSearch(term) {
  return useQuery({
    queryKey: ["giniflow", "lab", "test-names", term],
    queryFn: async () =>
      (await api.get(`/api/giniflow/lab/test-names?q=${encodeURIComponent(term)}`)).data,
    enabled: (term || "").trim().length >= 2,
    staleTime: 5 * 60_000,
  });
}

export function useSaveLabResults() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ orderId, caseNo, ...body }) =>
      (await api.post(resultsPath({ orderId, caseNo }), body)).data,
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow", "lab"] });
      queryClient.invalidateQueries({ queryKey: ["giniflow", "board"] });
    },
  });
}

function useLabReportAction(action) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ orderId, caseNo, ...body }) =>
      (await api.post(`${resultsPath({ orderId, caseNo })}/${action}`, body, { silentError: true }))
        .data,
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow", "lab"] });
      queryClient.invalidateQueries({ queryKey: ["giniflow", "board"] });
      queryClient.invalidateQueries({ queryKey: ["lab-analyzer-review"] });
    },
  });
}

export const useApproveLabResults = () => useLabReportAction("approve");

export const useIssueLabReport = () => useLabReportAction("issue");

export const useSaveReportCopy = () => useLabReportAction("print-copy");

export const useRemoveReportPdfs = () => useLabReportAction("remove-pdf");

export const useStopLabReportQr = () => useLabReportAction("stop-qr");

export function useFinishWithoutRest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ orderId, caseNo }) =>
      (
        await api.post(
          caseNo
            ? `/api/giniflow/lab/case/${encodeURIComponent(caseNo)}/complete`
            : `/api/giniflow/lab/${orderId}/complete`,
        )
      ).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["giniflow"] }),
  });
}

export function useAdvanceSample() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ orderId, to, reportUrl, thenBreak, site, collectedAt, alsoOthers }) =>
      (
        await api.post(`/api/giniflow/stations/lab/${orderId}/advance`, {
          to,
          reportUrl,
          thenBreak,
          site,
          collectedAt,
          alsoOthers,
        })
      ).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow", "lab"] });
      queryClient.invalidateQueries({ queryKey: ["giniflow", "vitals"] });
      // Uploading turns the patient green on the board and the MO queue.
      queryClient.invalidateQueries({ queryKey: ["giniflow", "board"] });
      queryClient.invalidateQueries({ queryKey: ["giniflow", "reception"] });
    },
  });
}

export function useCancelLabStart() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ orderId }) =>
      (await api.post(`/api/giniflow/stations/lab/${orderId}/cancel-start`, {})).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow", "lab"] });
      queryClient.invalidateQueries({ queryKey: ["giniflow", "board"] });
    },
  });
}

export function useCancelLabTest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ orderId, ...body }) =>
      (await api.post(`/api/giniflow/stations/lab/${orderId}/cancel-test`, body)).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["giniflow"] }),
  });
}

export function useCancelLabCase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body) =>
      (await api.post(`/api/giniflow/stations/lab/case/cancel-test`, body)).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["giniflow"] }),
  });
}

// Confirm-and-attribute on a hospital-lab case. Nothing reaches HealthRay — this
// records who chased the sample — so only the lab queries need refreshing.
export function useMarkLabCaseAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ caseNo, action, undo, thenBreak, site, collectedAt, alsoOthers }) =>
      (
        await api.post(`/api/giniflow/stations/lab/case/${caseNo}/action`, {
          action,
          undo,
          thenBreak,
          site,
          collectedAt,
          alsoOthers,
        })
      ).data,
    onSuccess: () => {
      for (const key of ["lab", "vitals", "board", "reception"]) {
        queryClient.invalidateQueries({ queryKey: ["giniflow", key] });
      }
    },
  });
}

// Admin override: attach a report to a HealthRay-run case the sync has not been
// able to fetch a PDF for.
export function useMarkCaseSentOutside() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ caseNo, thenBreak = false }) =>
      (
        await api.post(
          `/api/giniflow/stations/lab/case/${encodeURIComponent(caseNo)}/sent-outside`,
          { thenBreak },
        )
      ).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow", "lab"] });
      queryClient.invalidateQueries({ queryKey: ["giniflow", "board"] });
    },
  });
}

export function useUploadLabCaseReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      caseNo,
      file,
      confirmAdditional = false,
      outside = false,
      replace = false,
    }) => {
      const base64 = await base64Of(file);
      return (
        await api.post(
          `/api/giniflow/stations/lab/case/${caseNo}/${outside ? "outside-report" : "report"}`,
          {
            base64,
            confirmAdditional,
            ...(replace ? { replace: true } : {}),
            fileName: file.name,
            mediaType: file.type || "application/pdf",
          },
        )
      ).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow", "lab"] });
      // It can flip results_status, which is what the MO, doctor and board read.
      queryClient.invalidateQueries({ queryKey: ["giniflow", "board"] });
      queryClient.invalidateQueries({ queryKey: ["giniflow", "mo"] });
      queryClient.invalidateQueries({ queryKey: ["giniflow", "doctor"] });
    },
  });
}

// Where "View uploaded report" points.
//
// NOT the stored `reportUrl`: `patient-files` is a private bucket, so the public
// object URL 404s with "Bucket not found". This hits the API, which proxies the
// bytes with the service key and echoes the stored object's real content type —
// the one report on file is a PNG, not a PDF, so the path is `.file`, not
// `.pdf`. `?token=` because a tab opened on a URL carries no header — the same self-authenticating form the referral letter and
// the document stream already use.
export const reportHref = (orderId) =>
  `${API_URL}/api/giniflow/stations/lab/${orderId}/report.file?token=${encodeURIComponent(
    localStorage.getItem("gini_auth_token") || "",
  )}`;

const HOME_PLAN_KEY = ["giniflow", "lab", "home-plan"];

export function useHomePlan({ date, q = "", sameDay = false }) {
  const search = q.trim().length >= 2 ? q.trim() : "";
  return useQuery({
    queryKey: [...HOME_PLAN_KEY, date, search, sameDay],
    queryFn: async () =>
      (
        await api.get("/api/giniflow/stations/lab/home-plan", {
          params: {
            date,
            ...(search ? { q: search, allDates: true } : {}),
            ...(sameDay ? { sameDay: true } : {}),
          },
        })
      ).data,
    enabled: Boolean(date),
    refetchInterval: pollInterval,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
  });
}

const useHomePlanMutation = (send) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: HOME_PLAN_KEY });
      queryClient.invalidateQueries({ queryKey: HOME_COLLECTION_LOAD_KEY });
      queryClient.invalidateQueries({ queryKey: ["giniflow", "lab", "queue"] });
    },
  });
};

const homePlanUrl = (id, action = "") =>
  `/api/giniflow/stations/lab/home-plan/${id}${action ? `/${action}` : ""}`;

export const usePatchHomePlan = () =>
  useHomePlanMutation(async ({ id, ...fields }) => (await api.patch(homePlanUrl(id), fields)).data);

export const useSetHomeCollectionDate = () =>
  useHomePlanMutation(
    async ({ id, date }) => (await api.put(homePlanUrl(id, "collection-date"), { date })).data,
  );

export const useSetHomeRefusal = () =>
  useHomePlanMutation(
    async ({ id, refused, reason }) =>
      (await api.put(homePlanUrl(id, "refusal"), { refused, ...(reason ? { reason } : {}) })).data,
  );

export const useMarkHomeCollected = () =>
  useHomePlanMutation(
    async ({ id, collected, collectedAt }) =>
      (
        await api.put(homePlanUrl(id, "collected"), {
          collected,
          ...(collectedAt ? { collectedAt } : {}),
        })
      ).data,
  );

export const useOpenHomeVisit = () =>
  useHomePlanMutation(
    async ({ id, date }) => (await api.post(homePlanUrl(id, "visit"), { date })).data,
  );

export function useHomePlanHistory(id, enabled) {
  return useQuery({
    queryKey: [...HOME_PLAN_KEY, "history", id],
    queryFn: async () => (await api.get(homePlanUrl(id, "history"))).data,
    enabled: Boolean(id) && enabled,
  });
}

const LAB_HISTORY_KEY = ["giniflow", "lab", "history"];
const LAB_HISTORY_URL = "/api/giniflow/stations/lab/history";
export const LAB_SEARCH_MIN = 3;

export function useLabPatientSearch(q) {
  const search = q.trim();
  return useQuery({
    queryKey: [...LAB_HISTORY_KEY, "search", search],
    queryFn: async () =>
      (await api.get(`${LAB_HISTORY_URL}/search`, { params: { q: search } })).data,
    enabled: search.length >= LAB_SEARCH_MIN,
  });
}

export function useLabPatientReadings(patientId) {
  return useQuery({
    queryKey: [...LAB_HISTORY_KEY, "readings", patientId],
    queryFn: async () => (await api.get(`${LAB_HISTORY_URL}/patient/${patientId}/readings`)).data,
    enabled: Boolean(patientId),
  });
}

export function useLabPatientHistory(patientId) {
  return useQuery({
    queryKey: [...LAB_HISTORY_KEY, "patient", patientId],
    queryFn: async () => (await api.get(`${LAB_HISTORY_URL}/patient/${patientId}`)).data,
    enabled: Boolean(patientId),
  });
}

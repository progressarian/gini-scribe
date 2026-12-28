import { useEffect } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";

export const LAB_ANALYZERS_KEY = ["lab-analyzers"];
const BASE = "/api/lab-analyzers";
const LIVE_REFRESH_MS = 30000;
const FINISHED = new Set(["completed", "failed"]);

export function useAnalyzerSetup() {
  return useQuery({
    queryKey: [...LAB_ANALYZERS_KEY, "overview"],
    queryFn: async () => (await api.get(`${BASE}/overview`)).data,
    refetchInterval: LIVE_REFRESH_MS,
  });
}

export function useAnalyzerCodes(modelId, { includeRetired = false } = {}) {
  return useQuery({
    queryKey: [...LAB_ANALYZERS_KEY, "codes", modelId, includeRetired],
    queryFn: async () =>
      (
        await api.get(`${BASE}/models/${modelId}/codes`, {
          params: includeRetired ? { all: 1 } : {},
        })
      ).data,
    enabled: Boolean(modelId),
  });
}

export function useAnalyzerCoverage(enabled = true) {
  return useQuery({
    queryKey: [...LAB_ANALYZERS_KEY, "coverage"],
    queryFn: async () => (await api.get(`${BASE}/coverage`)).data,
    enabled,
  });
}

export function useAnalyzerTestSearch(q) {
  const term = q.trim();
  return useQuery({
    queryKey: [...LAB_ANALYZERS_KEY, "tests", term],
    queryFn: async () => (await api.get(`${BASE}/tests`, { params: { q: term } })).data,
    enabled: term.length >= 2,
    staleTime: 60000,
  });
}

export function useCodeImportStatus(jobId) {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: [...LAB_ANALYZERS_KEY, "import", jobId],
    queryFn: async () => (await api.get(`${BASE}/imports/${jobId}`)).data,
    enabled: Boolean(jobId),
    refetchInterval: (query) => (FINISHED.has(query.state.data?.state) ? false : 1000),
  });
  const finished = FINISHED.has(status.data?.state);
  useEffect(() => {
    if (!finished) return;
    queryClient.invalidateQueries({
      queryKey: LAB_ANALYZERS_KEY,
      predicate: (query) => query.queryKey[1] !== "import",
    });
  }, [finished, queryClient]);
  return status;
}

function useAnalyzersWrite(request) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (vars) => (await request(vars)).data,
    onSettled: () => queryClient.invalidateQueries({ queryKey: LAB_ANALYZERS_KEY }),
  });
}

export function useTestMachines() {
  return useQuery({
    queryKey: [...LAB_ANALYZERS_KEY, "test-machines"],
    queryFn: async () => (await api.get(`${BASE}/test-machines`)).data,
  });
}

export const useSetTestMachines = () =>
  useAnalyzersWrite(({ id, modelIds }) => api.put(`${BASE}/test-machines/${id}`, { modelIds }));

export function useMachineOrder() {
  return useQuery({
    queryKey: [...LAB_ANALYZERS_KEY, "machine-order"],
    queryFn: async () => (await api.get(`${BASE}/machine-order`)).data,
  });
}

export const useSaveMachineOrder = () =>
  useAnalyzersWrite((modelIds) => api.put(`${BASE}/machine-order`, { modelIds }));

export const useCreateBridge = () => useAnalyzersWrite((body) => api.post(`${BASE}/bridges`, body));
export const useUpdateBridge = () =>
  useAnalyzersWrite(({ id, ...body }) => api.put(`${BASE}/bridges/${id}`, body));
export const useSetBridgeActive = () =>
  useAnalyzersWrite(({ id, ...body }) => api.post(`${BASE}/bridges/${id}/active`, body));
export const useIssueBridgeKey = () =>
  useAnalyzersWrite(({ id }) => api.post(`${BASE}/bridges/${id}/key`));
export const useRevokeBridgeKey = () =>
  useAnalyzersWrite(({ id }) => api.post(`${BASE}/bridges/${id}/revoke`));

export const useCreateAnalyzerModel = () =>
  useAnalyzersWrite((body) => api.post(`${BASE}/models`, body));
export const useUpdateAnalyzerModel = () =>
  useAnalyzersWrite(({ id, ...body }) => api.put(`${BASE}/models/${id}`, body));

export const useCreateAnalyzer = () =>
  useAnalyzersWrite((body) => api.post(`${BASE}/analyzers`, body));
export const useUpdateAnalyzer = () =>
  useAnalyzersWrite(({ id, ...body }) => api.put(`${BASE}/analyzers/${id}`, body));
export const useSetAnalyzerActive = () =>
  useAnalyzersWrite(({ id, ...body }) => api.post(`${BASE}/analyzers/${id}/active`, body));

export const useCreateAnalyzerCode = () =>
  useAnalyzersWrite(({ modelId, ...body }) => api.post(`${BASE}/models/${modelId}/codes`, body));
export const useUpdateAnalyzerCode = () =>
  useAnalyzersWrite(({ id, ...body }) => api.put(`${BASE}/codes/${id}`, body));
export const useRetireAnalyzerCode = () =>
  useAnalyzersWrite(({ id }) => api.post(`${BASE}/codes/${id}/retire`));
export const useImportAnalyzerCodes = () =>
  useAnalyzersWrite(({ modelId, csv, dryRun }) =>
    api.post(`${BASE}/models/${modelId}/codes/import`, { csv, dryRun }),
  );

export const analyzerCodesCsvUrl = (modelId) => `${BASE}/models/${modelId}/codes.csv`;

const REVIEW = "/api/lab-analyzer-review";
export const LAB_REVIEW_KEY = ["lab-analyzer-review"];
const REVIEW_REFRESH_MS = 15000;
const SENDS_REFRESH_MS = 5000;

export function useAnalyzerReview({ enabled = true } = {}) {
  return useQuery({
    queryKey: [...LAB_REVIEW_KEY, "pending"],
    queryFn: async () => (await api.get(`${REVIEW}/pending`)).data,
    enabled,
    refetchInterval: REVIEW_REFRESH_MS,
  });
}

export function useAnalyzerBench({ enabled = true } = {}) {
  return useQuery({
    queryKey: [...LAB_REVIEW_KEY, "status"],
    queryFn: async () => (await api.get(`${REVIEW}/status`)).data,
    enabled,
    refetchInterval: REVIEW_REFRESH_MS,
  });
}

export function useAnalyzerResultHistory(id) {
  return useQuery({
    queryKey: [...LAB_REVIEW_KEY, "history", id],
    queryFn: async () => (await api.get(`${REVIEW}/results/${id}/history`)).data,
    enabled: Boolean(id),
  });
}

export function useAnalyzerQc({ analyzerId, date }) {
  return useQuery({
    queryKey: [...LAB_REVIEW_KEY, "qc", analyzerId || "all", date],
    queryFn: async () =>
      (
        await api.get(`${REVIEW}/qc`, {
          params: { date, ...(analyzerId ? { analyzer: analyzerId } : {}) },
        })
      ).data,
  });
}

export function useAnalyzerScans({ analyzerId, date }) {
  return useQuery({
    queryKey: [...LAB_REVIEW_KEY, "scans", analyzerId || "all", date],
    queryFn: async () =>
      (
        await api.get(`${REVIEW}/scans`, {
          params: { date, ...(analyzerId ? { analyzer: analyzerId } : {}) },
        })
      ).data,
    refetchInterval: REVIEW_REFRESH_MS,
  });
}

export function useAnalyzerSends({ analyzerId, date }) {
  return useQuery({
    queryKey: [...LAB_REVIEW_KEY, "sends", analyzerId || "all", date],
    queryFn: async () =>
      (
        await api.get(`${REVIEW}/sends`, {
          params: { date, ...(analyzerId ? { analyzer: analyzerId } : {}) },
        })
      ).data,
    refetchInterval: SENDS_REFRESH_MS,
  });
}

function useReviewWrite(request, { mutationKey, waitForRefresh = false } = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey,
    mutationFn: async (vars) => (await request(vars)).data,
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow", "board"] });
      const refreshed = Promise.all([
        queryClient.invalidateQueries({ queryKey: LAB_REVIEW_KEY }),
        queryClient.invalidateQueries({ queryKey: ["giniflow", "lab"] }),
      ]);
      return waitForRefresh ? refreshed : undefined;
    },
  });
}

export const useSendOrderAgain = () =>
  useReviewWrite((id) => api.post(`${REVIEW}/sends/${id}/again`));

const EDIT_VALUE_KEY = [...LAB_REVIEW_KEY, "edit-value"];

export const useEditAnalyzerValue = () =>
  useReviewWrite(({ id, ...body }) => api.post(`${REVIEW}/results/${id}/value`, body), {
    mutationKey: EDIT_VALUE_KEY,
    waitForRefresh: true,
  });

export const useIsSavingAnalyzerValue = () => useIsMutating({ mutationKey: EDIT_VALUE_KEY }) > 0;

export const useVerifyAnalyzerResults = () =>
  useReviewWrite(({ ids, overrideReason }) =>
    api.post(`${REVIEW}/verify`, overrideReason ? { ids, overrideReason } : { ids }),
  );
export const useLinkAnalyzerTube = () => useReviewWrite((body) => api.post(`${REVIEW}/link`, body));

export function useAnalyzerLinkCandidates(q) {
  const term = q.trim();
  return useQuery({
    queryKey: [...LAB_REVIEW_KEY, "link-candidates", term],
    queryFn: async () => (await api.get(`${REVIEW}/link-candidates`, { params: { q: term } })).data,
    enabled: term.length >= 2,
    staleTime: 15000,
  });
}
export const useRejectAnalyzerResults = () =>
  useReviewWrite(({ ids, reason }) => api.post(`${REVIEW}/reject`, { ids, reason }));
export const useRetryUnmatchedResults = () =>
  useReviewWrite(() => api.post(`${REVIEW}/retry-unmatched`));

export function useIgnoredCodes(modelId) {
  return useQuery({
    queryKey: [...LAB_ANALYZERS_KEY, "ignored", modelId],
    queryFn: async () => (await api.get(`${BASE}/models/${modelId}/ignored`)).data,
    enabled: Boolean(modelId),
  });
}

function useIgnoreWrite(request) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (vars) => (await request(vars)).data,
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: LAB_ANALYZERS_KEY });
      queryClient.invalidateQueries({ queryKey: LAB_REVIEW_KEY });
    },
  });
}

export const useIgnoreAnalyzerCodes = () =>
  useIgnoreWrite(({ modelId, ...body }) => api.post(`${BASE}/models/${modelId}/ignored`, body));
export const useUnignoreAnalyzerCode = () =>
  useIgnoreWrite((id) => api.delete(`${BASE}/ignored/${id}`));

export function useAnalyzerMessages({ enabled = true } = {}) {
  return useQuery({
    queryKey: [...LAB_REVIEW_KEY, "messages"],
    queryFn: async () => (await api.get(`${REVIEW}/messages`)).data,
    enabled,
    refetchInterval: REVIEW_REFRESH_MS,
  });
}
export function useAnalyzerMessage(id) {
  return useQuery({
    queryKey: ["lab-analyzer-message", id],
    queryFn: async () => (await api.get(`${REVIEW}/messages/${id}`)).data,
    staleTime: Infinity,
    gcTime: 0,
  });
}
export const useFixAnalyzerMessage = () =>
  useReviewWrite(({ id, ...body }) => api.post(`${REVIEW}/messages/${id}/fix`, body));
export const useRetryAnalyzerMessage = () =>
  useReviewWrite((id) => api.post(`${REVIEW}/messages/${id}/retry`));
export const useResolveAnalyzerMessage = () =>
  useReviewWrite(({ id, note }) => api.post(`${REVIEW}/messages/${id}/resolve`, { note }));

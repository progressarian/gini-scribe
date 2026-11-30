import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import { rxErrorOf } from "./useGiniflowRx";
import { pollInterval } from "./giniflowPolling";

const base = "/api/giniflow/stations/mo";

export function useMoQueue(date, q) {
  const search = q?.trim() || undefined;
  return useQuery({
    queryKey: ["giniflow", "mo", "queue", date || "today", search || ""],
    queryFn: async () =>
      (
        await api.get(`${base}/queue`, {
          params: { ...(date ? { date } : {}), ...(search ? { q: search } : {}) },
        })
      ).data,
    refetchInterval: pollInterval,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
  });
}

const patientKey = (visitId) => ["giniflow", "mo", "patient", visitId];

const usePatchMoPatient = () => {
  const queryClient = useQueryClient();
  return (visitId, patch) =>
    queryClient.setQueryData(patientKey(visitId), (old) => old && { ...old, ...patch });
};

export function useMoPatient(visitId) {
  return useQuery({
    queryKey: patientKey(visitId),
    queryFn: async () => (await api.get(`${base}/${visitId}`)).data,
    enabled: !!visitId,
  });
}

// Keyed on the visit: two patients on different schemes see different prices,
// and a shared cache entry would show one of them the other's tariff.
export function useTestPanels(visitId = null) {
  return useQuery({
    queryKey: ["giniflow", "mo", "test-panels", visitId || "base"],
    queryFn: async () =>
      (await api.get(`${base}/test-panels`, { params: visitId ? { visitId } : {} })).data,
    staleTime: 10 * 60_000,
  });
}

// Every action invalidates the board too: the MO is the station that moves
// patients into and out of the queue the Flow Manager watches.
const useMoAction = (fn) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow", "mo"] });
      queryClient.invalidateQueries({ queryKey: ["giniflow", "board"] });
      queryClient.invalidateQueries({ queryKey: ["giniflow", "reception"] });
    },
  });
};

export const useStartWorkup = () =>
  useMoAction(async (visitId) => (await api.post(`${base}/${visitId}/start`)).data);

// Deliberately NOT a useMoAction: this writes nothing, so there is nothing to
// invalidate. It hands back a proposal the MO confirms.
export const useExtractPlan = () =>
  useMutation({
    mutationFn: async ({ visitId, plan }) =>
      (await api.post(`${base}/${visitId}/extract-plan`, { plan })).data,
  });

export const useOrderTests = () =>
  useMoAction(
    async ({ visitId, ...order }) => (await api.post(`${base}/${visitId}/tests`, order)).data,
  );

export const useRemoveOrderedTest = (visitId) =>
  useMoAction(
    async ({ orderId, ...body }) =>
      (await api.post(`${base}/${visitId}/tests/${orderId}/remove`, body)).data,
  );

export const useSaveOrderNote = (visitId) =>
  useMoAction(
    async ({ orderId, note }) =>
      (await api.put(`${base}/${visitId}/tests/${orderId}/note`, { note })).data,
  );

export const useTakeOver = () =>
  useMoAction(async (visitId) => (await api.post(`${base}/${visitId}/takeover`)).data);

export const useReleaseWorkup = () =>
  useMoAction(async (visitId) => (await api.post(`${base}/${visitId}/release`)).data);

export const useReadyForDoctor = () =>
  useMoAction(async (visitId) => (await api.post(`${base}/${visitId}/ready`)).data);

export const useCloseWithoutDoctor = () =>
  useMoAction(async (visitId) => (await api.post(`${base}/${visitId}/close`)).data);

export const useAddDiagnosis = () =>
  useMoAction(
    async ({ patientId, ...diagnosis }) =>
      (await api.post(`/api/visit/${patientId}/diagnosis`, diagnosis)).data,
  );

export const useRemoveDiagnosis = () =>
  useMoAction(
    async ({ patientId, diagnosisId }) =>
      (await api.delete(`/api/visit/${patientId}/diagnosis/${diagnosisId}`)).data,
  );

export const useAddProposal = () =>
  useMoAction(
    async ({ visitId, ...proposal }) =>
      (await api.post(`${base}/${visitId}/proposals`, proposal)).data,
  );

export const useWithdrawProposal = () =>
  useMoAction(async (id) => (await api.delete(`${base}/proposals/${id}`)).data);

// The plan autosaves, so it must not invalidate the queue on every keystroke.
export function useSavePlan() {
  const patchPatient = usePatchMoPatient();
  return useMutation({
    mutationFn: async ({ visitId, plan, source }) =>
      (await api.put(`${base}/${visitId}/plan`, { plan, source })).data,
    onSuccess: (_, { visitId, plan }) => patchPatient(visitId, { plan }),
  });
}

export function useSaveWorkupDraft() {
  const patchPatient = usePatchMoPatient();
  return useMutation({
    mutationFn: async ({ visitId, draft }) =>
      (await api.put(`${base}/${visitId}/draft`, draft)).data,
    onSuccess: (saved, { visitId }) => patchPatient(visitId, saved),
  });
}

export async function fetchRxPreview(visitId) {
  try {
    const [preview, check] = await Promise.all([
      api.get(`${base}/${visitId}/prescription-preview.pdf`, { responseType: "blob" }),
      api.get(`${base}/${visitId}/finalize-check`),
    ]);
    return { pdf: preview.data, check: check.data };
  } catch (error) {
    const body = await rxErrorOf(error);
    throw new Error(body.error || "The preview could not be opened. Please try again.");
  }
}

const suggestionsKey = (visitId) => ["giniflow", "mo", "suggestions", visitId];

export function useMoSuggestions(visitId) {
  return useQuery({
    queryKey: suggestionsKey(visitId),
    queryFn: async () => (await api.get(`${base}/${visitId}/suggestions`)).data,
    enabled: !!visitId,
  });
}

export function useSaveSuggestion(visitId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ field, value }) =>
      (await api.put(`${base}/${visitId}/suggestions/${field}`, { value })).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: suggestionsKey(visitId) }),
  });
}

export function useMoAdviceChoices(visitId) {
  return useQuery({
    queryKey: ["giniflow", "mo", "advice-choices", visitId],
    queryFn: async () => (await api.get(`${base}/${visitId}/advice-choices`)).data,
    enabled: !!visitId,
    staleTime: 5 * 60 * 1000,
  });
}

export function useSaveEditNextVisit(visitId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (next) => (await api.put(`${base}/${visitId}/edit/next-visit`, next)).data,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["giniflow", "mo", "patient", visitId] }),
  });
}

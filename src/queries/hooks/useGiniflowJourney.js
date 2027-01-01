import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import { billingKeys } from "./useBillingMaster";

// The journey reception builds at check-in (29-RECEPTION-JOURNEY-PLAN.md).
// The reference data — visit types, catalog, templates, staff — is the /flow
// module's and is read through useFlow.js: one catalog, not two.

const invalidate = (queryClient) => {
  queryClient.invalidateQueries({ queryKey: ["giniflow", "reception"] });
  queryClient.invalidateQueries({ queryKey: ["giniflow", "arrivals"] });
  queryClient.invalidateQueries({ queryKey: ["giniflow", "board"] });
  queryClient.invalidateQueries({ queryKey: ["giniflow", "timeline"] });
  // Only the patients' journeys — NOT ["giniflow","journey","plan",…], which is
  // the visit type's template. Refetching that under an open check-in panel
  // would reset the steps reception had just edited.
  queryClient.invalidateQueries({
    predicate: (q) =>
      q.queryKey[0] === "giniflow" && q.queryKey[1] === "journey" && q.queryKey[2] !== "plan",
  });
};

// The default plan for a visit type, straight from its template.
export function useJourneyPlan(visitTypeId) {
  return useQuery({
    queryKey: ["giniflow", "journey", "plan", visitTypeId],
    queryFn: async () => (await api.get(`/api/giniflow/journey/plan/${visitTypeId}`)).data,
    enabled: !!visitTypeId,
    staleTime: 5 * 60_000,
  });
}

export function useHistoryTests(patientId, visitId, enabled = true) {
  return useQuery({
    queryKey: ["giniflow", "journey", "plan", "history-tests", patientId, visitId ?? "none"],
    queryFn: async () =>
      (
        await api.get("/api/giniflow/stations/reception/history-tests", {
          params: { patientId, ...(visitId ? { visitId } : {}) },
        })
      ).data.keys,
    enabled: enabled && !!patientId,
  });
}

// A patient's own journey. The server seeds one on first read for anyone the
// HealthRay sync checked in, so this never comes back empty for a real visit.
export function useJourney(visitId) {
  return useQuery({
    queryKey: ["giniflow", "journey", visitId],
    queryFn: async () => (await api.get(`/api/giniflow/journey/${visitId}`)).data,
    enabled: !!visitId,
  });
}

export function useCheckIn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ visitId, ...body }) =>
      (await api.post(`/api/giniflow/stations/reception/${visitId}/checkin`, body)).data,
    onSuccess: () => invalidate(queryClient),
  });
}

export function useArriveForAppointment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ visitId, ...body }) =>
      (await api.post(`/api/giniflow/stations/reception/${visitId}/arrive-for-appointment`, body))
        .data,
    onSuccess: () => invalidate(queryClient),
  });
}

export function useChangeToLabOnly() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (visitId) =>
      (await api.post(`/api/giniflow/stations/reception/${visitId}/lab-only`)).data,
    onSuccess: (_changed, visitId) => {
      invalidate(queryClient);
      queryClient.invalidateQueries({ queryKey: billingKeys.visitBills(visitId) });
      queryClient.invalidateQueries({
        predicate: ({ queryKey }) => queryKey[0] === "billing" && queryKey.at(-1) === "consultants",
      });
    },
  });
}

export function useJourneyStep() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ action, visitId, stepId, ...body }) => {
      if (action === "add")
        return (await api.post(`/api/giniflow/journey/${visitId}/steps`, body)).data;
      if (action === "remove")
        return (await api.delete(`/api/giniflow/journey/steps/${stepId}`)).data;
      if (action === "order")
        return (await api.post(`/api/giniflow/journey/${visitId}/order`, body)).data;
      return (await api.patch(`/api/giniflow/journey/steps/${stepId}`, body)).data;
    },
    onSuccess: () => invalidate(queryClient),
  });
}

export function useConsultChoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ visitId, choice }) =>
      (await api.put(`/api/giniflow/journey/${visitId}/consult-choice`, { choice })).data,
    onSuccess: (journey, { visitId }) => {
      queryClient.setQueryData(["giniflow", "journey", visitId], journey);
      invalidate(queryClient);
    },
  });
}

export function useChangeVisitType() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ visitId, visitTypeId }) =>
      (await api.put(`/api/giniflow/journey/${visitId}/visit-type`, { visitTypeId })).data,
    onSuccess: (journey, { visitId }) => {
      queryClient.setQueryData(["giniflow", "journey", visitId], journey);
      invalidate(queryClient);
      queryClient.invalidateQueries({
        predicate: (q) => q.queryKey.includes("consultation-suggestion"),
      });
    },
  });
}

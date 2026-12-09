import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import { pollInterval } from "./giniflowPolling";

// The priced test catalogue, for the check-in panel's test picker. A price list
// does not change while a patient is being arrived, so it is cached for the
// session rather than polled.
export function useReceptionTestCatalog() {
  return useQuery({
    queryKey: ["giniflow", "reception", "test-catalog"],
    queryFn: async () => (await api.get("/api/giniflow/stations/reception/catalog")).data.tests,
    staleTime: 10 * 60 * 1000,
  });
}

export function useReceptionQueue(date, q = "") {
  return useQuery({
    queryKey: ["giniflow", "reception", "queue", date || "today", q],
    queryFn: async () =>
      (
        await api.get("/api/giniflow/stations/reception/queue", {
          params: { ...(date ? { date } : {}), ...(q ? { q } : {}) },
        })
      ).data,
    refetchInterval: pollInterval,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
  });
}

export function useCancelReceptionTest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ orderId, ...body }) =>
      (await api.post(`/api/giniflow/stations/reception/${orderId}/cancel-test`, body)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow"] });
      queryClient.invalidateQueries({ queryKey: ["billing"] });
    },
  });
}

export function useCancelReceptionCase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body) =>
      (await api.post(`/api/giniflow/stations/reception/case/cancel-test`, body)).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["giniflow"] }),
  });
}

export function useCancelCharge() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ chargeId, ...body }) =>
      (await api.post(`/api/giniflow/stations/reception/charges/${chargeId}/cancel`, body)).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["giniflow"] }),
  });
}

export function useClearCharge() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ chargeId }) =>
      (await api.post(`/api/giniflow/stations/reception/charges/${chargeId}/clear`)).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["giniflow", "reception"] }),
  });
}

export function useClearPayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ orderId, ...body }) =>
      (await api.post(`/api/giniflow/stations/reception/${orderId}/clear`, body)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow", "reception"] });
      // Clearing a payment is what makes the sample task appear for the lab.
      queryClient.invalidateQueries({ queryKey: ["giniflow", "board"] });
    },
  });
}

export function useBackForTests() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ visitId, tests }) =>
      (await api.post(`/api/giniflow/stations/reception/${visitId}/back-for-tests`, { tests }))
        .data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["giniflow"] }),
  });
}

// ── Arrivals ────────────────────────────────────────────────────────────────
// Search is a server round-trip, not a filter over rendered rows: the day can
// hold 100+ patients and phone matching has to normalise the number the same way
// the rest of the repo does.
export function useArrivals(date, q = "") {
  return useQuery({
    queryKey: ["giniflow", "reception", "arrivals", date || "today", q],
    queryFn: async () =>
      (
        await api.get("/api/giniflow/stations/reception/arrivals", {
          params: { ...(date ? { date } : {}), ...(q ? { q } : {}) },
        })
      ).data,
    refetchInterval: pollInterval,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
  });
}

export function useWalkInSearch(q) {
  return useQuery({
    queryKey: ["giniflow", "reception", "walk-in-search", q],
    queryFn: async () =>
      (await api.get("/api/giniflow/stations/reception/walk-in/search", { params: { q } })).data,
    enabled: (q || "").trim().length >= 2,
    placeholderData: (prev) => prev,
  });
}

// One hook for all four arrival actions: they differ only in the path and the
// body, and the invalidation after them is identical.
export function useArrivalAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ visitId, action, reason }) =>
      (
        await api.post(
          `/api/giniflow/stations/reception/${visitId}/${action}`,
          action === "cancel" ? { reason } : {},
        )
      ).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow", "reception"] });
      // A patient entering or leaving the floor changes every other screen.
      queryClient.invalidateQueries({ queryKey: ["giniflow", "board"] });
      queryClient.invalidateQueries({ queryKey: ["giniflow", "stations"] });
    },
  });
}

export function useCheckInWalkIn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ patientId, appointmentId }) =>
      (
        await api.post("/api/giniflow/stations/reception/walk-in", {
          patientId,
          appointmentId: appointmentId ?? null,
        })
      ).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow", "reception"] });
      queryClient.invalidateQueries({ queryKey: ["giniflow", "board"] });
      queryClient.invalidateQueries({ queryKey: ["giniflow", "stations"] });
    },
  });
}

export function useReceptionHealthray({ enabled = true } = {}) {
  return useQuery({
    enabled,
    queryKey: ["giniflow", "reception", "healthray"],
    queryFn: async () => (await api.get("/api/giniflow/stations/reception/healthray")).data,
    refetchInterval: (query) =>
      query.state.data?.refresh?.running || query.state.data?.refresh?.queued ? 5000 : 60000,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
  });
}

export function useReceptionHealthrayRefresh() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      (await api.post("/api/giniflow/stations/reception/healthray/refresh")).data,
    onSuccess: (data) => {
      queryClient.setQueryData(["giniflow", "reception", "healthray"], data);
    },
  });
}

const BILL_RECHECK_MS = { loading: 5_000, blocked: 60_000, no_bill: 60_000 };

export function useHealthrayBill(patientId) {
  return useQuery({
    queryKey: ["giniflow", "reception", "healthray-bill", patientId],
    queryFn: async () =>
      (
        await api.get("/api/giniflow/stations/reception/healthray/bill", {
          params: { patientId },
        })
      ).data,
    enabled: !!patientId,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => BILL_RECHECK_MS[query.state.data?.status] ?? false,
    retry: false,
  });
}

const idList = (ids) => [...ids].sort().join(",");
const checkInBillOff = (error) => error?.response?.data?.code === "check_in_bill_off";

export function useArrivalBill(
  visitId,
  { skip = [], add = [], remove = [], plan = null } = {},
  enabled = true,
) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: [
      "giniflow",
      "reception",
      "arrival-bill",
      visitId,
      idList(skip),
      idList(add),
      idList(remove),
      plan,
    ],
    queryFn: async () =>
      plan
        ? (
            await api.post(`/api/giniflow/stations/reception/${visitId}/arrival-bill/preview`, {
              ...plan,
              skip,
              add,
              remove,
            })
          ).data
        : (
            await api.get(`/api/giniflow/stations/reception/${visitId}/arrival-bill`, {
              params: {
                ...(skip.length ? { skip: skip.join(",") } : {}),
                ...(add.length ? { add: add.join(",") } : {}),
                ...(remove.length ? { remove: remove.join(",") } : {}),
              },
            })
          ).data,
    enabled: Boolean(visitId) && enabled,
    staleTime: 30 * 1000,
    refetchOnWindowFocus: false,
    placeholderData: (prev) => prev,
    retry: (count, error) => !checkInBillOff(error) && count < 3,
  });
  const switchedOff = checkInBillOff(query.error);
  useEffect(() => {
    if (switchedOff) queryClient.invalidateQueries({ queryKey: ["billing", "desk-settings"] });
  }, [switchedOff, queryClient]);
  return query;
}

export function useCommitArrivalBill() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ visitId, ...body }) =>
      (await api.post(`/api/giniflow/stations/reception/${visitId}/arrival-bill`, body)).data,
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow"] });
      queryClient.invalidateQueries({ queryKey: ["billing"] });
    },
  });
}

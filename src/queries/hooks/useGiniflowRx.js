import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api, { API_URL } from "../../services/api";
import { pollInterval } from "./giniflowPolling";

const invalidate = (queryClient) => {
  queryClient.invalidateQueries({ queryKey: ["giniflow", "rx"] });
  queryClient.invalidateQueries({ queryKey: ["giniflow", "board"] });
  queryClient.invalidateQueries({ queryKey: ["giniflow", "pharmacy"] });
  queryClient.invalidateQueries({ queryKey: ["giniflow", "stations", "summary"] });
};

export function useRxQueue(date, q = "") {
  const search = q.trim().length >= 2 ? q.trim() : "";
  return useQuery({
    queryKey: ["giniflow", "rx", "queue", date || "today", search],
    queryFn: async () =>
      (
        await api.get("/api/giniflow/stations/rx/queue", {
          params: { ...(date ? { date } : {}), ...(search ? { q: search } : {}) },
        })
      ).data,
    refetchInterval: pollInterval,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
  });
}

export function useHandOverEchoReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ visitId }) =>
      (await api.post(`/api/giniflow/stations/rx/${visitId}/echo-handover`)).data,
    onSuccess: () => {
      invalidate(queryClient);
      queryClient.invalidateQueries({ queryKey: ["giniflow", "vitals"] });
    },
  });
}

export function useRxPatient(visitId) {
  return useQuery({
    queryKey: ["giniflow", "rx", "patient", visitId],
    queryFn: async () => (await api.get(`/api/giniflow/stations/rx/${visitId}`)).data,
    enabled: !!visitId,
  });
}

export function useStartRxExplain() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ visitId }) =>
      (await api.post(`/api/giniflow/stations/rx/${visitId}/start`)).data,
    onSuccess: () => invalidate(queryClient),
  });
}

export function useReturnRxToQueue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ visitId }) =>
      (await api.post(`/api/giniflow/stations/rx/${visitId}/return`)).data,
    onSuccess: () => invalidate(queryClient),
  });
}

export function useMarkRxExplained() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ visitId }) =>
      (await api.post(`/api/giniflow/stations/rx/${visitId}/explained`)).data,
    onSuccess: () => invalidate(queryClient),
  });
}

export function useAddRxFollowup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ visitId, action, remark }) =>
      (await api.post(`/api/giniflow/stations/rx/${visitId}/followup`, { action, remark })).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["giniflow", "rx"] }),
  });
}

export function useAddRxFollowupMany() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ visitIds, action, remark }) =>
      (
        await api.post(`/api/giniflow/stations/rx/followups/mark-all`, {
          visitIds,
          action,
          remark,
        })
      ).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["giniflow", "rx"] }),
  });
}

const ofDoctor = (doctor) => (doctor ? { params: { doctor } } : {});

export function useReissueRx() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ visitId, doctor }) =>
      (await api.post(`/api/giniflow/stations/rx/${visitId}/reissue`, null, ofDoctor(doctor))).data,
    onSuccess: () => invalidate(queryClient),
  });
}

const doctorQuery = (doctor) => (doctor ? `&doctor=${doctor}` : "");

export const medicineCardHref = (visitId, doctor) =>
  `${API_URL}/api/giniflow/stations/rx/${visitId}/medicine-card.pdf?token=${encodeURIComponent(
    localStorage.getItem("gini_auth_token") || "",
  )}${doctorQuery(doctor)}`;

export const printRxHref = (visitId, doctor) =>
  `${API_URL}/api/giniflow/stations/rx/${visitId}/print?token=${encodeURIComponent(
    localStorage.getItem("gini_auth_token") || "",
  )}${doctorQuery(doctor)}`;

// Ending a visit that never reaches a dispense — about nine in ten do not. The
// counter is where the visit actually ends, so the two people standing at it can
// say so (38-MANUAL-FLOOR-PLAN.md).
export function useEndVisit(station) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ visitId }) =>
      (await api.post(`/api/giniflow/stations/${station}/${visitId}/end-visit`)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow"] });
    },
  });
}

const RX_READY_TRIES = 12;
const RX_READY_WAIT_MS = 2000;

export async function rxErrorOf(error) {
  const data = error?.response?.data;
  if (data instanceof Blob) {
    try {
      return JSON.parse(await data.text());
    } catch {
      return {};
    }
  }
  return data || {};
}

export async function fetchPrintableRx(visitId, doctor) {
  let reissued = false;
  for (let attempt = 0; attempt < RX_READY_TRIES; attempt += 1) {
    try {
      const { data } = await api.get(`/api/giniflow/stations/rx/${visitId}/print`, {
        ...ofDoctor(doctor),
        responseType: "blob",
      });
      return data;
    } catch (error) {
      const body = await rxErrorOf(error);
      if (body.reason === "stale" && !reissued) {
        reissued = true;
        await api.post(`/api/giniflow/stations/rx/${visitId}/reissue`, null, ofDoctor(doctor));
        continue;
      }
      if (body.reason === "not_ready") {
        await new Promise((resolve) => setTimeout(resolve, RX_READY_WAIT_MS));
        continue;
      }
      throw Object.assign(new Error(body.error || "The prescription could not be opened"), {
        reason: body.reason,
        doctors: body.doctors,
      });
    }
  }
  throw new Error("The prescription is still being prepared — try Print Rx again in a minute");
}

export function useSaveRxVisitDates(visitId, doctor) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body) =>
      (await api.put(`/api/giniflow/stations/rx/${visitId}/next-visit`, body, ofDoctor(doctor)))
        .data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow", "rx", "patient", visitId] });
      queryClient.invalidateQueries({ queryKey: ["giniflow", "follow-up-load"] });
      queryClient.invalidateQueries({ queryKey: ["ghm", "list"] });
    },
  });
}

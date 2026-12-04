import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";

const LIMITS_KEY = ["giniflow", "follow-up-limits"];
export const FOLLOW_UP_LOAD_KEY = ["giniflow", "follow-up-load"];

export const fetchFollowUpLoad = async ({ from, to, visitId, patientId, doctor }) =>
  (
    await api.get("/api/giniflow/follow-up-load", {
      params: {
        from,
        to,
        ...(visitId ? { visitId } : {}),
        ...(patientId ? { patientId } : {}),
        ...(doctor ? { doctor } : {}),
      },
    })
  ).data;

export const followUpLoadQuery = ({ from, to, visitId, patientId, doctor }) => ({
  queryKey: [...FOLLOW_UP_LOAD_KEY, from, to, visitId || "", patientId || "", doctor || ""],
  queryFn: () => fetchFollowUpLoad({ from, to, visitId, patientId, doctor }),
  staleTime: 20_000,
});

export function useFollowUpLoad({ from, to, visitId, patientId, doctor, enabled = true }) {
  return useQuery({
    ...followUpLoadQuery({ from, to, visitId, patientId, doctor }),
    enabled: enabled && !!from && !!to,
  });
}

export function useInvalidateFollowUpLoad() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: FOLLOW_UP_LOAD_KEY });
}

export function useFollowUpLimits() {
  return useQuery({
    queryKey: LIMITS_KEY,
    queryFn: async () => (await api.get("/api/giniflow/follow-up-limits")).data.limits,
    staleTime: 30_000,
  });
}

export function useSaveFollowUpLimits() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (limits) =>
      (await api.put("/api/giniflow/follow-up-limits", limits)).data.limits,
    onSuccess: (limits) => {
      queryClient.setQueryData(LIMITS_KEY, limits);
      queryClient.invalidateQueries({ queryKey: FOLLOW_UP_LOAD_KEY });
    },
  });
}

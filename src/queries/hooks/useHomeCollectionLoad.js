import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";

const LIMITS_KEY = ["giniflow", "home-collection-limits"];
const LIMITS_URL = "/api/giniflow/home-collection-limits";
export const HOME_COLLECTION_LOAD_KEY = ["giniflow", "home-collection-load"];

export const homeCollectionLoadQuery = ({ from, to, patientId }) => ({
  queryKey: [...HOME_COLLECTION_LOAD_KEY, from, to, patientId || ""],
  queryFn: async () =>
    (
      await api.get("/api/giniflow/home-collection-load", {
        params: { from, to, ...(patientId ? { patientId } : {}) },
      })
    ).data,
  staleTime: 20_000,
});

export function useHomeCollectionDay({ date, patientId, enabled = true }) {
  const active = enabled && !!date;
  const load = useQuery({
    ...homeCollectionLoadQuery({ from: date, to: date, patientId }),
    enabled: active,
  });
  const { allowedPerDay = null, maxPerDay = null } = load.data?.limits ?? {};
  const count = load.data?.days?.[date] ?? 0;
  const full = active && !!maxPerDay && count >= maxPerDay;
  return {
    count,
    allowedPerDay,
    maxPerDay,
    full,
    over: active && !full && !!allowedPerDay && count + 1 > allowedPerDay,
    loading: active && load.isLoading,
    failed: active && load.isError,
    ready: active && !!load.data,
  };
}

export function useHomeCollectionLimits() {
  return useQuery({
    queryKey: LIMITS_KEY,
    queryFn: async () => (await api.get(LIMITS_URL)).data.limits,
    staleTime: 30_000,
  });
}

export function useSaveHomeCollectionLimits() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (limits) => (await api.put(LIMITS_URL, limits)).data.limits,
    onSuccess: (limits) => {
      queryClient.setQueryData(LIMITS_KEY, limits);
      queryClient.invalidateQueries({ queryKey: HOME_COLLECTION_LOAD_KEY });
    },
  });
}

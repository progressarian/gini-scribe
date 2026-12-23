import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";

const seriesKey = ["flow", "file-series"];

export function useFileSeries() {
  return useQuery({
    queryKey: seriesKey,
    queryFn: async () => (await api.get("/api/flow/file-series")).data,
  });
}

export function useSaveFileSeries() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => (await api.put("/api/flow/file-series", input)).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: seriesKey }),
  });
}

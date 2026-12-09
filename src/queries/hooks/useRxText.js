import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import { visitWriteKey } from "./useGiniflowPrescription";

const rxTextPath = (visitId, field, station) =>
  `/api/giniflow/stations/${station}/${visitId}/rx-text/${field}`;

export const rxTextKey = (visitId, field) => ["giniflow", "rx-text", field, visitId];

export function useRxText(visitId, field, station = "doctor") {
  return useQuery({
    queryKey: rxTextKey(visitId, field),
    queryFn: async () => (await api.get(rxTextPath(visitId, field, station))).data,
    enabled: !!visitId,
  });
}

export function useSaveRxText(visitId, field, station = "doctor") {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: visitWriteKey(visitId),
    mutationFn: async (text) => (await api.put(rxTextPath(visitId, field, station), { text })).data,
    onSuccess: (data) =>
      queryClient.setQueryData(rxTextKey(visitId, field), (prev) => ({
        ...prev,
        text: data?.text ?? "",
      })),
  });
}

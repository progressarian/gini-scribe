import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import { visitWriteKey } from "./useGiniflowPrescription";

const rxNotesPath = (visitId, station) => `/api/giniflow/stations/${station}/${visitId}/rx-notes`;

export const rxNotesKey = (visitId) => ["giniflow", "rx-notes", visitId];

export function useRxNotes(visitId, station = "doctor") {
  return useQuery({
    queryKey: rxNotesKey(visitId),
    queryFn: async () => (await api.get(rxNotesPath(visitId, station))).data,
    enabled: !!visitId,
  });
}

export function useSaveRxNotes(visitId, station = "doctor") {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: visitWriteKey(visitId),
    mutationFn: async (notes) => (await api.put(rxNotesPath(visitId, station), { notes })).data,
    onSuccess: (data) =>
      queryClient.setQueryData(rxNotesKey(visitId), { notes: data?.notes ?? "" }),
  });
}

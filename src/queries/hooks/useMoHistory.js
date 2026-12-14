import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";

const historyKey = (patientId) => ["patient-mo-history", patientId];
const historyUrl = (patientId) => `/api/patients/${patientId}/mo-history`;

export function useMoHistory(patientId, enabled = true) {
  return useQuery({
    queryKey: historyKey(patientId),
    queryFn: async () => (await api.get(historyUrl(patientId))).data,
    enabled: !!patientId && enabled,
  });
}

export function useSaveMoHistory({ onSaved } = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ patientId, body, baseVersionId }) =>
      (await api.post(historyUrl(patientId), { body, baseVersionId })).data,
    onSuccess: (history, variables) => {
      queryClient.setQueryData(historyKey(variables.patientId), history);
      onSaved?.(variables.patientId, history, variables);
    },
    onError: (_error, { patientId }) =>
      queryClient.invalidateQueries({ queryKey: historyKey(patientId) }),
  });
}

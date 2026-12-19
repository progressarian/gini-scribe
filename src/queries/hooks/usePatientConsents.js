import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import { qk } from "../keys";

export function usePatientConsents(patientId) {
  return useQuery({
    queryKey: qk.patientConsents.one(patientId),
    enabled: Boolean(patientId),
    queryFn: async () => (await api.get(`/api/patients/${patientId}/consents`)).data,
  });
}

export function useSaveConsents(patientId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (answers) =>
      (await api.post(`/api/patients/${patientId}/consents`, answers)).data,
    onSuccess: (data) => {
      queryClient.setQueryData(qk.patientConsents.one(patientId), data);
      queryClient.invalidateQueries({ queryKey: ["giniflow", "reception", "arrivals"] });
    },
  });
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import { qk } from "../keys";

export function useReadPastedVisit() {
  return useMutation({
    mutationFn: async (text) => (await api.post("/api/pasted-visits/read", { text })).data,
  });
}

export function usePastedVisitContext(patientId, visitDate, doctorId) {
  return useQuery({
    queryKey: qk.pastedVisits.context(patientId, visitDate, doctorId ?? null),
    queryFn: async () =>
      (
        await api.get("/api/pasted-visits/context", {
          params: {
            patient_id: patientId,
            visit_date: visitDate,
            doctor_id: doctorId || undefined,
          },
        })
      ).data,
    enabled: Boolean(patientId && visitDate),
  });
}

export function useSavePastedVisit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (visit) => (await api.post("/api/pasted-visits", visit)).data,
    onSuccess: ({ patient_id }, { visit_date }) => {
      queryClient.invalidateQueries({ queryKey: qk.pastedVisits.context(patient_id, visit_date) });
      queryClient.invalidateQueries({ queryKey: ["visit", String(patient_id)] });
      queryClient.invalidateQueries({ queryKey: qk.patient.full(patient_id) });
    },
  });
}

export function useDoctorChoices() {
  return useQuery({
    queryKey: ["doctors", "active"],
    queryFn: async () => (await api.get("/api/doctors")).data,
    staleTime: 10 * 60 * 1000,
  });
}

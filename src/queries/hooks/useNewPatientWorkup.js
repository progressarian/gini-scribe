import { hashKey, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import { qk } from "../keys";

const isSameVisitBeforeBooking = (key, patientId, visitId) =>
  !!key && hashKey(key) === hashKey(qk.visit.workup(patientId, null, visitId));

export function useNewPatientWorkup(patientId, appointmentId, visitId) {
  return useQuery({
    queryKey: qk.visit.workup(patientId, appointmentId, visitId),
    queryFn: async () => {
      const { data } = await api.get(`/api/visit/${patientId}/workup`, {
        params: {
          ...(appointmentId && { appointment_id: appointmentId }),
          ...(visitId && { visit_id: visitId }),
        },
      });
      return data;
    },
    enabled: !!patientId,
    placeholderData: (previous, previousQuery) =>
      visitId && isSameVisitBeforeBooking(previousQuery?.queryKey, patientId, visitId)
        ? previous
        : undefined,
    staleTime: 30_000,
  });
}

export function useSaveNewPatientWorkup(patientId, appointmentId, visitId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body) =>
      (
        await api.put(`/api/visit/${patientId}/workup`, {
          ...body,
          ...(appointmentId && { appointment_id: appointmentId }),
          ...(visitId && { visit_id: visitId }),
        })
      ).data,
    onSuccess: (data, body) => {
      if (body.correction) {
        qc.invalidateQueries({ queryKey: ["visit", String(patientId), "workup"] });
        if (body.allergy) qc.invalidateQueries({ queryKey: ["visit", String(patientId)] });
        return;
      }
      qc.setQueryData(qk.visit.workup(patientId, appointmentId, visitId), (old) =>
        old ? { ...old, workup: data.workup, allergy: data.allergy } : old,
      );
      if (body.allergy) qc.invalidateQueries({ queryKey: ["visit", String(patientId)] });
    },
  });
}

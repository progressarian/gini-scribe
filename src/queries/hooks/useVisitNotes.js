import { useQuery } from "@tanstack/react-query";
import api from "../../services/api";
import { qk } from "../keys";

export function useVisitNotes(patientId, enabled = true) {
  return useQuery({
    queryKey: qk.visit.notes(patientId),
    queryFn: async () => (await api.get(`/api/visit-notes/${patientId}`)).data?.notes || [],
    enabled: !!patientId && enabled,
    staleTime: 30_000,
  });
}

export async function fetchVisitNotePrescription(patientId, appointmentId) {
  const res = await api.get(`/api/visit-notes/${patientId}/${appointmentId}/prescription.pdf`, {
    responseType: "blob",
  });
  return res.data instanceof Blob && res.data.type === "application/pdf"
    ? res.data
    : new Blob([res.data], { type: "application/pdf" });
}

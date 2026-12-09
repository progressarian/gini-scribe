import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";

const certificatesKey = (patientId, visitId) => ["medical-certificates", patientId, visitId];
const base = (patientId) => `/api/visit/${patientId}/medical-certificates`;

export function useMedicalCertificates(patientId, visitId) {
  return useQuery({
    queryKey: certificatesKey(patientId, visitId),
    queryFn: async () => (await api.get(base(patientId), { params: { visitId } })).data,
    enabled: !!patientId && !!visitId,
    retry: false,
  });
}

export function useIssueCertificate(patientId, visitId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (certificate) =>
      (await api.post(base(patientId), { ...certificate, visitId })).data,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: certificatesKey(patientId, visitId) }),
  });
}

export const fetchCertificatePdf = async (patientId, certificateId) =>
  (await api.get(`${base(patientId)}/${certificateId}/pdf`, { responseType: "blob" })).data;

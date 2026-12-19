import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { saveBlob } from "../../components/billing/importText";
import api from "../../services/api";
import { qk } from "../keys";

const listHook = (path, key) => (params) =>
  useQuery({
    queryKey: key(params),
    placeholderData: keepPreviousData,
    queryFn: async () => (await api.get(path, { params })).data,
  });

export const usePrivacyRequests = listHook("/api/privacy/requests", qk.privacy.requests);
export const useRecordAccess = listHook("/api/privacy/access-log", qk.privacy.accessLog);

export function usePrivacyRequest(id) {
  return useQuery({
    queryKey: qk.privacy.request(id),
    queryFn: async () => (await api.get(`/api/privacy/requests/${id}`)).data,
  });
}

export function useCreatePrivacyRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body) => (await api.post("/api/privacy/requests", body)).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.privacy.all }),
  });
}

export function useUpdatePrivacyRequest(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body) => (await api.post(`/api/privacy/requests/${id}/status`, body)).data,
    onSettled: () => queryClient.invalidateQueries({ queryKey: qk.privacy.all }),
  });
}

export function usePatientMatches(q) {
  return useQuery({
    queryKey: qk.privacy.patients(q),
    enabled: q.length >= 3,
    queryFn: async () =>
      (await api.get("/api/patients", { params: { q, limit: 5 } })).data?.data || [],
  });
}

export const useRecordCopy = (id) =>
  useMutation({
    mutationFn: async () => {
      const { data } = await api.get(`/api/privacy/requests/${id}/record-copy.pdf`, {
        responseType: "blob",
      });
      saveBlob({ blob: data, fileName: `record-copy-${id}.pdf` });
    },
  });

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api.js";

const KEY = "medicine-collection";
const filled = (params) => Object.fromEntries(Object.entries(params).filter(([, value]) => value));

const useCollectionQuery = (name, url, params, options) =>
  useQuery({
    queryKey: [KEY, name, url, params],
    queryFn: async () => (await api.get(url, { params: filled(params) })).data,
    ...options,
  });

export const useCollectionWorklist = (params) =>
  useCollectionQuery("worklist", "/api/pharmacy/collection/today", params, {
    placeholderData: keepPreviousData,
  });

export const usePatientCollection = (patientId, date) =>
  useCollectionQuery("patient", `/api/patients/${patientId}/collection`, { date });

export const useCollectionReport = (params, enabled) =>
  useCollectionQuery("report", "/api/pharmacy/collection/report", params, {
    placeholderData: keepPreviousData,
    enabled,
  });

export const useNotCollected = (params, enabled) =>
  useCollectionQuery("not-collected", "/api/pharmacy/collection/not-collected", params, {
    placeholderData: keepPreviousData,
    enabled,
  });

export const useCollectionHistory = (patientId) =>
  useCollectionQuery("history", `/api/patients/${patientId}/collection/history`, {});

export function useSaveCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ patientId, ...body }) =>
      (await api.post(`/api/patients/${patientId}/collection/bulk`, body)).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

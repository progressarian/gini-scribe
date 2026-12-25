import { keepPreviousData, useQuery } from "@tanstack/react-query";
import api from "../../services/api.js";

const BASE = "/api/app-patients";

export const appPatientKeys = {
  all: ["app-patients"],
  list: (params) => ["app-patients", "list", params],
  conditions: ["app-patients", "conditions"],
  logs: (genieId) => ["app-patients", "logs", genieId],
};

export function useAppPatients(params) {
  return useQuery({
    queryKey: appPatientKeys.list(params),
    queryFn: async () => (await api.get(`${BASE}/non-gini`, { params })).data,
    placeholderData: keepPreviousData,
  });
}

export function useAppPatientConditions() {
  return useQuery({
    queryKey: appPatientKeys.conditions,
    queryFn: async () => (await api.get(`${BASE}/conditions`)).data?.data ?? [],
    staleTime: 5 * 60_000,
  });
}

export function useAppPatientLogs(genieId) {
  return useQuery({
    queryKey: appPatientKeys.logs(genieId),
    queryFn: async () => (await api.get(`${BASE}/${encodeURIComponent(genieId)}/logs`)).data ?? {},
  });
}

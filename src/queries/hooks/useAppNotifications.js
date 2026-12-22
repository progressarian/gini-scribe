import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";

const BASE = "/api/app-notifications";
const BUSY_REFRESH_MS = 4000;
const IDLE_REFRESH_MS = 30_000;

export const appNotificationKeys = {
  categories: ["app-notifications", "categories"],
  options: ["app-notifications", "options"],
  patients: (q) => ["app-notifications", "patients", q],
  preview: (body) => ["app-notifications", "preview", body],
  campaigns: ["app-notifications", "campaigns"],
  automatic: (params) => ["app-notifications", "automatic", params],
};

const get = (path, params) => async () => (await api.get(`${BASE}/${path}`, { params })).data;

export const isInProgress = (c) =>
  c.status === "sending" || (c.status === "scheduled" && new Date(c.scheduled_at) <= new Date());

export function useNotificationCategories() {
  return useQuery({ queryKey: appNotificationKeys.categories, queryFn: get("categories") });
}

export function useSetNotificationCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ category, enabled }) =>
      (await api.put(`${BASE}/categories/${category}`, { enabled })).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["app-notifications"] }),
  });
}

export function useAudienceOptions() {
  return useQuery({
    queryKey: appNotificationKeys.options,
    queryFn: get("options"),
    staleTime: 5 * 60_000,
  });
}

export function useAppPatientSearch(q) {
  return useQuery({
    queryKey: appNotificationKeys.patients(q),
    queryFn: get("patients", { q }),
    enabled: q.length >= 2,
  });
}

export function useAudiencePreview(body) {
  return useQuery({
    queryKey: appNotificationKeys.preview(body),
    queryFn: async () => (await api.post(`${BASE}/preview`, body)).data,
    enabled: Boolean(body),
    staleTime: 0,
    retry: false,
  });
}

export function useCampaigns(params) {
  return useQuery({
    queryKey: [...appNotificationKeys.campaigns, params],
    queryFn: get("campaigns", params),
    placeholderData: keepPreviousData,
    refetchInterval: ({ state }) =>
      state.data?.items.some(isInProgress) ? BUSY_REFRESH_MS : IDLE_REFRESH_MS,
  });
}

export function useAutomaticNotifications(params) {
  return useQuery({
    queryKey: appNotificationKeys.automatic(params),
    queryFn: get("automatic", params),
    placeholderData: keepPreviousData,
  });
}

function useCampaignMutation(mutationFn) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => qc.invalidateQueries({ queryKey: appNotificationKeys.campaigns }),
  });
}

export function useSendCampaign() {
  return useCampaignMutation(async (body) => (await api.post(`${BASE}/campaigns`, body)).data);
}

export function useCancelCampaign() {
  return useCampaignMutation(async (id) => (await api.post(`${BASE}/campaigns/${id}/cancel`)).data);
}

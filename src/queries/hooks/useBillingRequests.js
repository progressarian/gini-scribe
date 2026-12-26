import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import { billingKeys } from "./useBillingMaster";

const INBOX = "/api/billing/master/requests";

export const INBOX_POLL_MS = 15_000;

function useDecision(send) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSettled: () => queryClient.invalidateQueries({ queryKey: billingKeys.all }),
  });
}

export function useApproveDeskRequest() {
  return useDecision(
    async ({ id, ...body }) => (await api.post(`${INBOX}/${id}/approve`, body)).data,
  );
}

export function useRejectDeskRequest() {
  return useDecision(
    async ({ id, note }) => (await api.post(`${INBOX}/${id}/reject`, { note })).data,
  );
}

export function useRequestSearch({ status, kind, from, to, q, page, limit = 20 }) {
  const search = q.trim().length >= 2 ? q.trim() : "";
  const params = {
    ...(status && status !== "all" ? { status } : {}),
    ...(kind ? { kind } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(search ? { q: search } : {}),
    page: String(page),
    limit: String(limit),
  };
  return useQuery({
    queryKey: billingKeys.requestInbox({ search: params }),
    queryFn: async () => (await api.get(`${INBOX}/search`, { params })).data,
    refetchInterval: INBOX_POLL_MS,
    refetchIntervalInBackground: false,
    placeholderData: keepPreviousData,
  });
}

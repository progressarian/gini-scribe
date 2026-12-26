import { useQuery } from "@tanstack/react-query";
import api from "../../services/api";

const retryUnlessRefused = (count, e) => !(e?.response?.status < 500) && count < 1;

export function useShiftHandover(id) {
  return useQuery({
    queryKey: ["billing", "staff", "handover", id],
    queryFn: async () => (await api.get(`/api/billing/shifts/${id}/handover`)).data,
    enabled: Boolean(id),
    retry: retryUnlessRefused,
  });
}

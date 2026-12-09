import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";

const BASE = "/api/app-offers";

export const appOfferKeys = {
  all: ["app-offers"],
};

export function useAppOffers() {
  return useQuery({
    queryKey: appOfferKeys.all,
    queryFn: async () => (await api.get(BASE)).data,
  });
}

function useOfferMutation(fn) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: appOfferKeys.all }),
  });
}

export function useCreateAppOffer() {
  return useOfferMutation(async (body) => (await api.post(BASE, body)).data);
}

export function useUpdateAppOffer() {
  return useOfferMutation(async ({ id, ...body }) => (await api.patch(`${BASE}/${id}`, body)).data);
}

export function useDeleteAppOffer() {
  return useOfferMutation(async (id) => (await api.delete(`${BASE}/${id}`)).data);
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";

const BASE = "/api/app-service-options";

export const appServiceOptionKeys = {
  all: ["app-service-options"],
};

export function useAppServiceOptions() {
  return useQuery({
    queryKey: appServiceOptionKeys.all,
    queryFn: async () => (await api.get(BASE)).data,
  });
}

function useOptionMutation(fn) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: appServiceOptionKeys.all }),
  });
}

export function useCreateAppServiceOption() {
  return useOptionMutation(async (body) => (await api.post(BASE, body)).data);
}

export function useUpdateAppServiceOption() {
  return useOptionMutation(
    async ({ id, ...body }) => (await api.patch(`${BASE}/${id}`, body)).data,
  );
}

// The new order shows at once and goes back if the server refuses it.
export function useReorderAppServiceOptions() {
  const qc = useQueryClient();
  const queryKey = appServiceOptionKeys.all;
  return useMutation({
    mutationFn: async (body) => (await api.put(`${BASE}/order`, body)).data,
    onMutate: async ({ ids }) => {
      await qc.cancelQueries({ queryKey });
      const before = qc.getQueryData(queryKey);
      const place = new Map(ids.map((id, i) => [id, i + 1]));
      qc.setQueryData(queryKey, (list = []) =>
        list
          .map((o) => (place.has(o.id) ? { ...o, sort_order: place.get(o.id) } : o))
          .sort((a, b) => a.sort_order - b.sort_order),
      );
      return { before };
    },
    onError: (_e, _body, context) => qc.setQueryData(queryKey, context?.before),
    onSettled: () => qc.invalidateQueries({ queryKey }),
  });
}

export function useDeleteAppServiceOption() {
  return useOptionMutation(async (id) => (await api.delete(`${BASE}/${id}`)).data);
}

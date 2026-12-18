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

export function useDeleteAppServiceOption() {
  return useOptionMutation(async (id) => (await api.delete(`${BASE}/${id}`)).data);
}

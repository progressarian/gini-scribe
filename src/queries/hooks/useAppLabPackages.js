import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";

const BASE = "/api/app-lab-packages";

export const appLabPackageKeys = {
  all: ["app-lab-packages"],
};

export function useAppLabPackages() {
  return useQuery({
    queryKey: appLabPackageKeys.all,
    queryFn: async () => (await api.get(BASE)).data,
  });
}

function usePackageMutation(fn) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: appLabPackageKeys.all }),
  });
}

export function useCreateAppLabPackage() {
  return usePackageMutation(async (body) => (await api.post(BASE, body)).data);
}

export function useUpdateAppLabPackage() {
  return usePackageMutation(
    async ({ id, ...body }) => (await api.patch(`${BASE}/${id}`, body)).data,
  );
}

export function useDeleteAppLabPackage() {
  return usePackageMutation(async (id) => (await api.delete(`${BASE}/${id}`)).data);
}

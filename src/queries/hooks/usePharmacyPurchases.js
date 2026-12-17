import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import useAuthStore from "../../stores/authStore";
import { CAPABILITIES, hasCapability } from "../../../shared/permissions";

const BASE = "/api/pharmacy/purchases";

export const purchaseKeys = {
  all: ["pharmacy-purchases"],
  list: (params) => ["pharmacy-purchases", "list", params],
  one: (id) => ["pharmacy-purchases", "one", String(id)],
  history: (medicineId) => ["pharmacy-purchases", "history", String(medicineId)],
};

export const medicineHistoryQuery = (medicineId) => ({
  queryKey: purchaseKeys.history(medicineId),
  queryFn: async () =>
    (await api.get(`${BASE}/history`, { params: { medicine_id: medicineId } })).data,
  staleTime: 60_000,
});

export function useMedicinePurchaseHistory(medicineId) {
  return useQuery({ ...medicineHistoryQuery(medicineId), enabled: Boolean(medicineId) });
}

const STOCK_KEYS = [["pharmacy-stock"], ["pharmacy-batches"]];

export function usePurchaseList(params) {
  return useQuery({
    queryKey: purchaseKeys.list(params),
    queryFn: async () => (await api.get(BASE, { params })).data,
    placeholderData: keepPreviousData,
  });
}

export function usePurchase(id) {
  return useQuery({
    queryKey: purchaseKeys.one(id),
    queryFn: async () => (await api.get(`${BASE}/${id}`)).data,
    enabled: Boolean(id),
  });
}

function usePurchaseMutation(request, { touchesStock = false } = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => (await request(input)).data,
    onSuccess: (purchase) => {
      queryClient.setQueryData(purchaseKeys.one(purchase.id), purchase);
      queryClient.invalidateQueries({ queryKey: [...purchaseKeys.all, "list"] });
      if (touchesStock) {
        queryClient.invalidateQueries({ queryKey: [...purchaseKeys.all, "history"] });
        for (const key of STOCK_KEYS) queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
}

export const useCreatePurchase = () => usePurchaseMutation((input) => api.post(BASE, input));

export const useSavePurchase = () =>
  usePurchaseMutation(({ id, ...input }) => api.put(`${BASE}/${id}`, input));

export const usePostPurchase = () =>
  usePurchaseMutation(({ id, version }) => api.post(`${BASE}/${id}/post`, { version }), {
    touchesStock: true,
  });

export const useSubmitPurchase = () =>
  usePurchaseMutation(({ id, version }) => api.post(`${BASE}/${id}/submit`, { version }));

export function usePurchaseVendors({ enabled = true } = {}) {
  return useQuery({
    queryKey: [...purchaseKeys.all, "vendors"],
    queryFn: async () => (await api.get(`${BASE}/vendors`)).data,
    enabled,
  });
}

export function usePurchasesToApprove() {
  const role = useAuthStore((s) => s.currentDoctor?.role);
  const params = { status: "to_approve", limit: 1 };
  const query = useQuery({
    queryKey: purchaseKeys.list(params),
    queryFn: async () => (await api.get(BASE, { params })).data,
    enabled: hasCapability(role, CAPABILITIES.PHARMACY_PURCHASE),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  return query.data?.total ?? 0;
}

export const useCancelPurchase = () =>
  usePurchaseMutation(({ id, version, reason }) =>
    api.post(`${BASE}/${id}/cancel`, { version, reason }),
  );

export const RECEIPT_TEMPLATE_URL = `${BASE}/template.xlsx`;

export function useAddStock() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (line) => (await api.post(`${BASE}/add-stock`, line)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...purchaseKeys.all, "list"] });
      for (const key of STOCK_KEYS) queryClient.invalidateQueries({ queryKey: key });
    },
  });
}

export const STOCK_IMPORT_BASE = `${BASE}/stock-import`;
export const STOCK_IMPORT_TEMPLATE_URL = `${STOCK_IMPORT_BASE}/template.xlsx`;
export const STOCK_IMPORT_INVALIDATE = [
  ...STOCK_KEYS,
  purchaseKeys.all,
  ["pharmacy-medicines"],
  ["pharmacy-vendors"],
];

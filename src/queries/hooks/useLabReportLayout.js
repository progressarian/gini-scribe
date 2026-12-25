import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";

const BASE = "/api/lab-report-layout";
const LAYOUT_KEY = ["lab-report-layout"];
export const LAB_REPORT_PREVIEW_KEY = ["lab-report-preview"];

export const labReportImagePath = (name) => `${BASE}/images/${name}`;

export const useLabReportLayout = () =>
  useQuery({ queryKey: LAYOUT_KEY, queryFn: async () => (await api.get(BASE)).data });

function useLayoutMutation(send) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (layout) => (await send(layout)).data,
    onSuccess: (saved) => queryClient.setQueryData(LAYOUT_KEY, saved),
  });
}

export const useSaveLabReportLayout = () => useLayoutMutation((layout) => api.put(BASE, layout));

export const useResetLabReportLayout = () => useLayoutMutation(() => api.delete(BASE));

export const useLabReportPreview = (layoutKey, enabled) =>
  useQuery({
    queryKey: [...LAB_REPORT_PREVIEW_KEY, layoutKey],
    queryFn: async () =>
      (await api.post(`${BASE}/preview.pdf`, JSON.parse(layoutKey), { responseType: "blob" })).data,
    placeholderData: keepPreviousData,
    enabled,
  });

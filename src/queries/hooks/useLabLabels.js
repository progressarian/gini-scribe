import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import { rxErrorOf } from "./useGiniflowRx";

export const LAB_LABELS_KEY = ["lab-labels"];
const BASE = "/api/lab-labels";
const STATION = "/api/giniflow/stations/lab/labels";

export function useLabelSettings() {
  return useQuery({
    queryKey: [...LAB_LABELS_KEY, "settings"],
    queryFn: async () => (await api.get(`${BASE}/settings`)).data,
  });
}

export function useSampleTypes({ includeInactive = false } = {}) {
  return useQuery({
    queryKey: [...LAB_LABELS_KEY, "sample-types", includeInactive],
    queryFn: async () =>
      (await api.get(`${BASE}/sample-types`, { params: includeInactive ? { all: 1 } : {} })).data,
  });
}

export function useReportSampleTypes() {
  return useQuery({
    queryKey: [...LAB_LABELS_KEY, "report-sample-types"],
    queryFn: async () => (await api.get(`${BASE}/report-sample-types`)).data,
  });
}

function useLabelsWrite(request) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (vars) => (await request(vars)).data,
    onSettled: () => queryClient.invalidateQueries({ queryKey: LAB_LABELS_KEY }),
  });
}

export const useSaveLabelSettings = () =>
  useLabelsWrite((body) => api.put(`${BASE}/settings`, body));

export const useCreateSampleType = () =>
  useLabelsWrite((body) => api.post(`${BASE}/sample-types`, body));

export const useUpdateSampleType = () =>
  useLabelsWrite(({ id, ...body }) => api.put(`${BASE}/sample-types/${id}`, body));

export const useSetSampleTypeActive = () =>
  useLabelsWrite(({ id, ...body }) => api.post(`${BASE}/sample-types/${id}/active`, body));

export const useSetReportSampleTypes = () =>
  useLabelsWrite(({ reportId, sampleTypeIds }) =>
    api.put(`${BASE}/report-sample-types/${reportId}`, { sampleTypeIds }),
  );

async function pdfRequest(url, body) {
  try {
    return (await api.post(url, body, { responseType: "blob" })).data;
  } catch (error) {
    const data = await rxErrorOf(error);
    throw Object.assign(new Error(data.error || "Could not make the labels"), {
      response: { status: error?.response?.status, data },
    });
  }
}

export const fetchLabelPreview = (settings) => pdfRequest(`${BASE}/preview.pdf`, settings);

const refPath = (ref) =>
  ref.kind === "case"
    ? `${STATION}/case/${encodeURIComponent(ref.caseNo)}`
    : `${STATION}/order/${ref.orderId}`;

export const useSampleLabelPlan = () =>
  useMutation({ mutationFn: async (ref) => (await api.post(`${refPath(ref)}/prepare`)).data });

export const useAssignSampleTest = () =>
  useMutation({
    mutationFn: async ({ ref, testName, sampleTypeId }) =>
      (await api.post(`${refPath(ref)}/assign`, { testName, sampleTypeId })).data,
  });

export const usePrintSampleLabels = () =>
  useMutation({ mutationFn: (body) => pdfRequest(`${STATION}/print`, body) });

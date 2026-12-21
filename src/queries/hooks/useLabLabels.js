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

const sampleTypeLinks = (path, idField) => ({
  key: [...LAB_LABELS_KEY, path],
  path: `${BASE}/${path}`,
  idField,
});

const REPORT_LINKS = sampleTypeLinks("report-sample-types", "reportId");
const TEST_LINKS = sampleTypeLinks("test-sample-types", "testId");

const useSampleTypeLinks = (links) =>
  useQuery({
    queryKey: links.key,
    queryFn: async () => (await api.get(links.path)).data,
  });

export const useReportSampleTypes = () => useSampleTypeLinks(REPORT_LINKS);
export const useTestSampleTypes = () => useSampleTypeLinks(TEST_LINKS);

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

const withLinks = (idField, id, sampleTypeIds) => (rows) =>
  rows?.map((row) => (row[idField] === id ? { ...row, sampleTypeIds } : row));

function useSetSampleTypeLinks(links) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, sampleTypeIds }) =>
      (await api.put(`${links.path}/${id}`, { sampleTypeIds })).data,
    onMutate: async ({ id, sampleTypeIds }) => {
      await queryClient.cancelQueries({ queryKey: links.key });
      const before = queryClient.getQueryData(links.key);
      queryClient.setQueryData(links.key, withLinks(links.idField, id, sampleTypeIds));
      return { before };
    },
    onError: (_error, _vars, context) => {
      if (context?.before) queryClient.setQueryData(links.key, context.before);
    },
    onSuccess: (saved) =>
      queryClient.setQueryData(
        links.key,
        withLinks(links.idField, saved[links.idField], saved.sampleTypeIds),
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: LAB_LABELS_KEY }),
  });
}

export const useSetReportSampleTypes = () => useSetSampleTypeLinks(REPORT_LINKS);
export const useSetTestSampleTypes = () => useSetSampleTypeLinks(TEST_LINKS);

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
    mutationFn: async ({ ref, testName, sampleTypeId, remember }) =>
      (await api.post(`${refPath(ref)}/assign`, { testName, sampleTypeId, remember })).data,
  });

export const useAssignTestMachine = () =>
  useMutation({
    mutationFn: async ({ ref, testName, modelIds, remember }) =>
      (await api.post(`${refPath(ref)}/machine`, { testName, modelIds, remember })).data,
  });

export const usePrintSampleLabels = () =>
  useMutation({ mutationFn: (body) => pdfRequest(`${STATION}/print`, body) });

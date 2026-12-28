import { useMutation, useQuery } from "@tanstack/react-query";
import api from "../../services/api";
import { fileNameOf, readBlobError } from "./useBillingMaster";
import { labReportFileName } from "../../../shared/labReportFiles.js";

const BASE = "/api/lab-reports";

const withoutBlanks = (filters = {}) =>
  Object.fromEntries(Object.entries(filters).filter(([, value]) => value));

const retryUnlessRefused = (count, e) => !(e?.response?.status < 500) && count < 1;

export function useLabReportCatalog() {
  return useQuery({
    queryKey: ["lab-reports", "catalog"],
    queryFn: async () => (await api.get(BASE)).data,
    staleTime: 5 * 60_000,
    retry: retryUnlessRefused,
  });
}

export function useLabReport(key, filters, { enabled = true } = {}) {
  const params = withoutBlanks(filters);
  return useQuery({
    queryKey: ["lab-reports", key ?? "none", params],
    queryFn: async () => (await api.get(`${BASE}/${key}`, { params })).data,
    enabled: Boolean(key) && enabled,
    staleTime: 60_000,
    placeholderData: (prev) => (prev?.key === key ? prev : undefined),
    retry: retryUnlessRefused,
  });
}

export function useLabReportExport() {
  return useMutation({
    mutationFn: async ({ key, filters }) => {
      const response = await api
        .get(`${BASE}/${key}/export.xlsx`, { params: withoutBlanks(filters), responseType: "blob" })
        .catch(readBlobError);
      return {
        blob: response.data,
        fileName: fileNameOf(response.headers, labReportFileName(key, filters)),
      };
    },
  });
}

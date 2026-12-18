import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import api from "../../services/api";
import { fileNameOf, readBlobError } from "./useBillingMaster";

const baseOf = (station) => `/api/giniflow/stations/${station}/report`;

const withoutBlanks = (params) =>
  Object.fromEntries(Object.entries(params).filter(([, value]) => value));

const retryUnlessRefused = (count, e) => !(e?.response?.status < 500) && count < 1;

export function useMachineReport(station, filters, { enabled = true } = {}) {
  const params = withoutBlanks(filters);
  return useQuery({
    queryKey: ["giniflow", station, "report", params],
    queryFn: async () => (await api.get(baseOf(station), { params })).data,
    enabled,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    retry: retryUnlessRefused,
  });
}

export function useMachineReportExport(station) {
  return useMutation({
    mutationFn: async (filters) => {
      const response = await api
        .get(`${baseOf(station)}/export.xlsx`, {
          params: withoutBlanks(filters),
          responseType: "blob",
        })
        .catch(readBlobError);
      return {
        blob: response.data,
        fileName: fileNameOf(
          response.headers,
          `${station}-report-${filters.from}-to-${filters.to}.xlsx`,
        ),
      };
    },
  });
}

import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import api from "../../services/api";
import { billingKeys, fileNameOf, readBlobError } from "./useBillingMaster";

const SHEET = "/api/billing/patient-sheet";

const cleanParams = (filters) =>
  Object.fromEntries(
    Object.entries(filters ?? {})
      .map(([key, value]) => [key, Array.isArray(value) ? value.join(",") : value])
      .filter(([, value]) => value !== "" && value !== null),
  );

const retryUnlessRefused = (count, error) => {
  const status = error?.response?.status;
  return !(status >= 400 && status < 500) && count < 2;
};

export function usePatientSheet(filters, enabled = true) {
  const params = cleanParams(filters);
  return useQuery({
    queryKey: [...billingKeys.all, "patient-sheet", params],
    queryFn: async () => (await api.get(SHEET, { params })).data,
    placeholderData: keepPreviousData,
    retry: retryUnlessRefused,
    enabled,
  });
}

export function usePatientSheetExport() {
  return useMutation({
    mutationFn: async (filters) => {
      const response = await api
        .get(`${SHEET}/export`, { params: cleanParams(filters), responseType: "blob" })
        .catch(readBlobError);
      return {
        blob: response.data,
        fileName: fileNameOf(response.headers, "opd-master-sheet.xlsx"),
      };
    },
  });
}

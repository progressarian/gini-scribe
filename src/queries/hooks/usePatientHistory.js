import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import api, { API_URL } from "../../services/api";
import { qk } from "../keys";

const BASE = "/api/patient-history";

export const HISTORY_SEARCH_MIN = 3;

const pdfHref = (path) =>
  `${API_URL}${BASE}/${path}?token=${encodeURIComponent(localStorage.getItem("gini_auth_token") || "")}`;

export const pharmacyBillHref = (patientId, billId) =>
  pdfHref(`${patientId}/pharmacy-bills/${billId}/bill.pdf`);

export const approvedReportHref = (patientId, { orderId, caseNo }) =>
  pdfHref(
    `${patientId}/lab-reports/${caseNo ? `case/${encodeURIComponent(caseNo)}` : `order/${orderId}`}/report.pdf`,
  );

export function usePatientHistorySearch(q) {
  const term = q.trim();
  return useInfiniteQuery({
    queryKey: qk.patientHistory.search(term),
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) =>
      (await api.get(`${BASE}/search`, { params: { q: term, offset: pageParam }, signal })).data,
    getNextPageParam: (last, pages) =>
      last.more ? pages.reduce((sum, page) => sum + page.patients.length, 0) : undefined,
    enabled: term.length >= HISTORY_SEARCH_MIN,
  });
}

export function usePatientHistory(patientId) {
  return useQuery({
    queryKey: qk.patientHistory.summary(patientId),
    queryFn: async ({ signal }) => (await api.get(`${BASE}/${patientId}`, { signal })).data,
    enabled: !!patientId,
    staleTime: 0,
  });
}

export function usePatientHistorySection(patientId, section) {
  return useInfiniteQuery({
    queryKey: qk.patientHistory.section(patientId, section),
    initialPageParam: 0,
    staleTime: 0,
    queryFn: async ({ pageParam, signal }) =>
      (await api.get(`${BASE}/${patientId}/${section}`, { params: { offset: pageParam }, signal }))
        .data,
    getNextPageParam: (last, pages) =>
      last.more ? pages.reduce((sum, page) => sum + page.records.length, 0) : undefined,
  });
}

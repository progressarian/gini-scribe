import { useQuery } from "@tanstack/react-query";
import api from "../../services/api";
import useAuthStore from "../../stores/authStore";
import { CAPABILITIES as CAP, hasCapability } from "../../../shared/permissions";

export const APPROVALS_WAITING_KEY = ["billing", "approvals-waiting"];

const POLL_MS = 30_000;

export function useApprovalAccess() {
  const doctor = useAuthStore((s) => s.currentDoctor);
  const desk = hasCapability(doctor, CAP.BILLING_MASTER);
  const tests = hasCapability(doctor, CAP.GINIFLOW_TEST_CANCEL_DECIDE);
  const releases = hasCapability(doctor, CAP.LAB_REPORT_RELEASE_DECIDE);
  const dates =
    hasCapability(doctor, CAP.APP_DATE_VISIT_DECIDE) ||
    hasCapability(doctor, CAP.APP_DATE_LAB_DECIDE);
  const services = hasCapability(doctor, CAP.APP_DATE_VISIT_DECIDE);
  return {
    desk,
    tests,
    releases,
    dates,
    services,
    any: desk || tests || releases || dates || services,
  };
}

export function useApprovalsWaiting() {
  const access = useApprovalAccess();
  const { data, isError } = useQuery({
    queryKey: APPROVALS_WAITING_KEY,
    queryFn: async () => (await api.get("/api/approvals/waiting")).data,
    enabled: access.any,
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
  const desk = data?.deskRequests ?? 0;
  const tests = data?.testCancellations ?? 0;
  const releases = data?.reportReleases ?? 0;
  const dates = data?.dateChanges ?? 0;
  const services = data?.serviceRequests ?? 0;
  return {
    ...access,
    deskCount: desk,
    testsCount: tests,
    releasesCount: releases,
    datesCount: dates,
    servicesCount: services,
    total: desk + tests + releases + dates + services,
    loaded: !!data,
    failed: isError,
  };
}

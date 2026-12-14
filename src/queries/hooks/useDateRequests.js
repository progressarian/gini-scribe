import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "../../services/api";
import useAuthStore from "../../stores/authStore";
import { qk } from "../keys";
import { CAPABILITIES as CAP, hasCapability } from "../../../shared/permissions";

const APP_ACTOR = /\(app request\)$/;

export const setFromApp = (setBy) => APP_ACTOR.test(String(setBy || "").trim());

// App requests by appointment id, for the "Patient asked for" and "Approved ·
// from app" flags on /ghm and the lab home plan. Empty for anyone who can't
// decide that kind.
export function useAppDateRequests(kind, key = "appointment_id") {
  const doctor = useAuthStore((s) => s.currentDoctor);
  const allowed = hasCapability(
    doctor,
    kind === "visit" ? CAP.APP_DATE_VISIT_DECIDE : CAP.APP_DATE_LAB_DECIDE,
  );
  const params = { kind };
  const { data } = useQuery({
    queryKey: qk.dateRequests.list(params),
    queryFn: async () => (await api.get("/api/date-requests", { params })).data,
    enabled: allowed,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  return useMemo(() => {
    const pending = new Map();
    const approved = new Map();
    for (const r of data?.items ?? []) {
      const into = r.status === "pending" ? pending : r.status === "approved" ? approved : null;
      if (into && r[key] && !into.has(r[key])) into.set(r[key], r);
    }
    return { pending, approved };
  }, [data, key]);
}

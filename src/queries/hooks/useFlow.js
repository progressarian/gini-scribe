// React Query hooks for the Patient Flow module. Reads poll on an interval
// (the flow tables live in the main Postgres, which the frontend's Genie
// Supabase realtime client can't see — see FLOW_MANAGEMENT_PLAN.md §6).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import { qk } from "../keys";

const today = () => new Date().toISOString().split("T")[0];
const errMsg = (err, fallback) =>
  err?.response?.data?.error || err?.response?.data?.message || err?.message || fallback;

// ── Reference data (cached longer — rarely changes) ──
// all=true returns deactivated types too — only Settings wants those, so that a
// type switched off can still be switched back on. Same shape as
// useFlowStepCatalog below.
export function useFlowVisitTypes(all = false) {
  return useQuery({
    queryKey: [...qk.flow.visitTypes(), all ? "all" : "active"],
    queryFn: async () => (await api.get(`/api/flow/visit-types${all ? "?all=1" : ""}`)).data,
    staleTime: all ? 0 : 5 * 60_000,
  });
}
export function useFlowStepCatalog(all = false) {
  return useQuery({
    queryKey: [...qk.flow.stepCatalog(), all ? "all" : "active"],
    queryFn: async () => (await api.get(`/api/flow/step-catalog${all ? "?all=1" : ""}`)).data,
    staleTime: all ? 0 : 5 * 60_000,
  });
}
export function useFlowTemplate(visitType) {
  return useQuery({
    queryKey: qk.flow.template(visitType),
    queryFn: async () => (await api.get(`/api/flow/templates/${visitType}`)).data,
    enabled: !!visitType,
    staleTime: 5 * 60_000,
  });
}
export function useFlowStaff(role) {
  return useQuery({
    queryKey: qk.flow.staff(role),
    queryFn: async () =>
      (await api.get(`/api/flow/staff${role ? `?role=${encodeURIComponent(role)}` : ""}`)).data,
    staleTime: 5 * 60_000,
  });
}

// ── Live reads (polling) ──
export function useFlowVisits(date = today(), status, options = {}, q = "") {
  return useQuery({
    queryKey: [...qk.flow.visits(date, status), q || "all"],
    queryFn: async () => {
      const params = new URLSearchParams({ date });
      if (status) params.set("status", status);
      if (q) params.set("q", q);
      return (await api.get(`/api/flow/visits?${params}`)).data;
    },
    refetchInterval: 15_000,
    staleTime: 5_000,
    ...options,
  });
}
export function useFlowQueue(role, date = today(), options = {}) {
  return useQuery({
    queryKey: qk.flow.queue(role, date),
    queryFn: async () => (await api.get(`/api/flow/queue/${role}?date=${date}`)).data,
    enabled: !!role,
    refetchInterval: 10_000,
    staleTime: 3_000,
    ...options,
  });
}
// Active flow visit for the patient currently open in a clinical view.
export function useFlowActiveVisit({ patientDbId, fileNo } = {}, options = {}) {
  return useQuery({
    queryKey: qk.flow.activeVisit(patientDbId, fileNo),
    queryFn: async () => {
      const params = new URLSearchParams();
      if (patientDbId) params.set("patient_db_id", patientDbId);
      if (fileNo) params.set("file_no", fileNo);
      return (await api.get(`/api/flow/active-visit?${params}`)).data;
    },
    enabled: !!(patientDbId || fileNo),
    refetchInterval: 15_000,
    staleTime: 5_000,
    ...options,
  });
}

// ── Mutations ── (invalidate the whole flow family so every open view refreshes)
function useFlowMutation(mutationFn) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.flow.all }),
  });
}

export function useFlowAdvance() {
  return useFlowMutation(async ({ visitId, step_data, step_id, skip, reason }) => {
    try {
      return (
        await api.post(`/api/flow/visits/${visitId}/advance`, {
          step_data,
          step_id,
          skip,
          reason,
        })
      ).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not advance step"));
    }
  });
}
export function useFlowMyPatients(date = today(), options = {}) {
  return useQuery({
    queryKey: [...qk.flow.all, "my-patients", date],
    queryFn: async () => (await api.get(`/api/flow/my-patients?date=${date}`)).data,
    refetchInterval: 15_000,
    staleTime: 5_000,
    ...options,
  });
}
export function useFlowOfferVisit() {
  return useFlowMutation(async ({ visitId, to_doctor_id, to_doctor_name, reason }) => {
    try {
      return (
        await api.post(`/api/flow/visits/${visitId}/offer`, {
          to_doctor_id,
          to_doctor_name,
          reason,
        })
      ).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not offer this patient"));
    }
  });
}
export function useFlowAcceptOffer() {
  return useFlowMutation(async (visitId) => {
    try {
      return (await api.post(`/api/flow/visits/${visitId}/offer/accept`)).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not accept this patient"));
    }
  });
}
export function useFlowDeclineOffer() {
  return useFlowMutation(async ({ visitId, reason }) => {
    try {
      return (await api.post(`/api/flow/visits/${visitId}/offer/decline`, { reason })).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not decline this patient"));
    }
  });
}
export function useFlowResultsIn() {
  return useFlowMutation(async (stepId) => {
    try {
      return (await api.post(`/api/flow/steps/${stepId}/results-in`)).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not mark results received"));
    }
  });
}
export function useFlowClaimStep() {
  return useFlowMutation(async (stepId) => {
    try {
      return (await api.post(`/api/flow/steps/${stepId}/claim`)).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not take this patient"));
    }
  });
}
export function useFlowCancelCallIn() {
  return useFlowMutation(async (stepId) => {
    try {
      return (await api.post(`/api/flow/steps/${stepId}/cancel-start`)).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not cancel the call-in"));
    }
  });
}
export function useFlowReleaseStep() {
  return useFlowMutation(async (stepId) => {
    try {
      return (await api.post(`/api/flow/steps/${stepId}/release`)).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not release this patient"));
    }
  });
}
export function useFlowEndVisit() {
  return useFlowMutation(async ({ visitId, reason, complete_current, step_data }) => {
    try {
      return (
        await api.post(`/api/flow/visits/${visitId}/end`, { reason, complete_current, step_data })
      ).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not end the visit"));
    }
  });
}
export function useFlowStartStep() {
  return useFlowMutation(async (arg) => {
    const { stepId, ...checks } = typeof arg === "object" && arg ? arg : { stepId: arg };
    // checks carries the lab call-in answers, or paper_rx at the nurse's desk.
    try {
      return (await api.post(`/api/flow/steps/${stepId}/start`, checks)).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not call in patient"));
    }
  });
}
export function useFlowAddStep() {
  return useFlowMutation(async ({ visitId, ...body }) => {
    try {
      return (await api.post(`/api/flow/visits/${visitId}/steps`, body)).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not add step"));
    }
  });
}
export function useFlowRemoveStep() {
  return useFlowMutation(async (arg) => {
    // Accepts either a bare stepId (back-compat) or { stepId, reason }.
    const { stepId, reason } = typeof arg === "object" && arg !== null ? arg : { stepId: arg };
    try {
      return (
        await api.delete(`/api/flow/steps/${stepId}`, {
          data: reason ? { reason } : undefined,
        })
      ).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not remove step"));
    }
  });
}

// ── Admin settings ──
export function useFlowEditVisitType() {
  return useFlowMutation(async ({ id, ...body }) => {
    try {
      return (await api.patch(`/api/flow/visit-types/${id}`, body)).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not update benchmark"));
    }
  });
}
// Replaces a visit type's whole default journey. The body must carry every step
// to keep — the endpoint rewrites the template rather than patching it.
export function useFlowSaveTemplate() {
  return useFlowMutation(async ({ visitTypeId, steps }) => {
    try {
      return (await api.put(`/api/flow/templates/${visitTypeId}`, { steps })).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not save the journey"));
    }
  });
}
export function useFlowCreateVisitType() {
  return useFlowMutation(async (body) => {
    try {
      return (await api.post("/api/flow/visit-types", body)).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not create visit type"));
    }
  });
}
export function useFlowDeleteVisitType() {
  return useFlowMutation(async (id) => {
    try {
      return (await api.delete(`/api/flow/visit-types/${id}`)).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not delete visit type"));
    }
  });
}
export function useFlowMachineOptions(enabled = true) {
  return useQuery({
    queryKey: [...qk.flow.stepCatalog(), "machine-options"],
    queryFn: async () => (await api.get("/api/flow/step-catalog/machine-options")).data,
    enabled,
    staleTime: 60_000,
  });
}
export function useFlowSaveMachine() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...body }) => {
      try {
        return (await api.patch(`/api/flow/step-catalog/${id}`, body)).data;
      } catch (err) {
        throw new Error(errMsg(err, "Could not save the machine"));
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.flow.all });
      qc.invalidateQueries({ queryKey: ["giniflow", "machines"] });
    },
  });
}
export function useFlowEditCatalog() {
  return useFlowMutation(async ({ id, ...body }) => {
    try {
      return (await api.patch(`/api/flow/step-catalog/${id}`, body)).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not update step"));
    }
  });
}
export function useFlowCreateCatalogStep() {
  return useFlowMutation(async (body) => {
    try {
      return (await api.post("/api/flow/step-catalog", body)).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not create step"));
    }
  });
}
export function useFlowDeleteCatalogStep() {
  return useFlowMutation(async (id) => {
    try {
      return (await api.delete(`/api/flow/step-catalog/${id}`)).data;
    } catch (err) {
      throw new Error(errMsg(err, "Could not delete step"));
    }
  });
}

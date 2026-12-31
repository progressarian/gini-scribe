import { useCallback } from "react";
import api from "../services/api";
import { toast } from "../stores/uiStore";
import { refusalOr } from "../lib/twoDoctorRefusal";

export function useVisitMutations(patientId, refreshData, appointmentId) {
  const extra = appointmentId ? { appointment_id: appointmentId } : {};

  const addLab = useCallback(
    async (data) => {
      try {
        await api.post(`/api/visit/${patientId}/lab`, { ...data, ...extra });
        toast("Lab value added", "success");
        await refreshData();
        return { success: true };
      } catch (e) {
        toast(
          (e.response?.status === 409 && e.response.data?.error) || "Failed to add lab value",
          "error",
        );
        return { success: false };
      }
    },
    [patientId, refreshData, extra],
  );

  const editLab = useCallback(
    async (labId, data) => {
      try {
        await api.patch(`/api/visit/${patientId}/lab/${labId}`, data);
        toast("Lab value updated", "success");
        await refreshData();
        return { success: true };
      } catch {
        toast("Failed to update lab value", "error");
        return { success: false };
      }
    },
    [patientId, refreshData],
  );

  const addSymptom = useCallback(
    async (data, opts = {}) => {
      try {
        await api.post(`/api/visit/${patientId}/symptom`, { ...data, ...extra });
        if (!opts.silent) toast("Symptom added", "success");
        if (!opts.skipRefresh) await refreshData();
        return { success: true };
      } catch {
        if (!opts.silent) toast("Failed to add symptom", "error");
        return { success: false };
      }
    },
    [patientId, refreshData, extra],
  );

  const updateSymptomStatus = useCallback(
    async (id, status) => {
      try {
        await api.patch(`/api/visit/${patientId}/symptom/${id}`, { status });
        await refreshData();
        return { success: true };
      } catch {
        toast("Failed to update symptom status", "error");
        return { success: false };
      }
    },
    [patientId, refreshData],
  );

  const addInvestigations = useCallback(
    async (items, opts = {}) => {
      try {
        const { data } = await api.patch(`/api/visit/${patientId}/investigations`, { items });
        if (!opts.skipRefresh) await refreshData();
        return { success: true, added: data?.added ?? 0 };
      } catch {
        if (!opts.silent) toast("Failed to save investigations", "error");
        return { success: false };
      }
    },
    [patientId, refreshData],
  );

  const addReferral = useCallback(
    async (data) => {
      try {
        await api.post(`/api/visit/${patientId}/referral`, { ...data, ...extra });
        toast("Referral added", "success");
        await refreshData();
        return { success: true };
      } catch {
        toast("Failed to add referral", "error");
        return { success: false };
      }
    },
    [patientId, refreshData],
  );

  const uploadDocument = useCallback(
    async (data) => {
      try {
        const { data: doc } = await api.post(`/api/visit/${patientId}/document`, data);
        toast("Document uploaded", "success");
        await refreshData();
        return { success: true, docId: doc?.id };
      } catch {
        toast("Failed to upload document", "error");
        return { success: false };
      }
    },
    [patientId, refreshData],
  );

  const updateFollowUp = useCallback(
    async (data) => {
      try {
        await api.patch(`/api/visit/${patientId}/followup`, { ...data, ...extra });
        toast("Follow-up date updated", "success");
        await refreshData();
        return { success: true };
      } catch (err) {
        toast(
          (err.response?.status < 500 && err.response.data?.error) ||
            "Failed to update follow-up date",
          "error",
        );
        return { success: false };
      }
    },
    [patientId, refreshData, extra],
  );

  const updateVitals = useCallback(
    async (vitalsData, latestVitals) => {
      try {
        const isToday = (dateStr) => {
          const d = new Date(dateStr);
          const now = new Date();
          return (
            d.getFullYear() === now.getFullYear() &&
            d.getMonth() === now.getMonth() &&
            d.getDate() === now.getDate()
          );
        };
        // App-logged rows have synthetic ids like "app:123" and live in
        // patient_vitals_log. Edit them in place via the dedicated
        // app-vitals route so the latest reading on /visit can be corrected
        // irrespective of which side originally logged it.
        const isAppRow = typeof latestVitals?.id === "string" && latestVitals.id.startsWith("app:");
        if (isAppRow) {
          const logId = latestVitals.id.slice("app:".length);
          await api.patch(`/api/visit/${patientId}/app-vitals/${logId}`, vitalsData);
        } else if (
          latestVitals?.id &&
          latestVitals?.recorded_at &&
          isToday(latestVitals.recorded_at)
        ) {
          await api.patch(`/api/visit/${patientId}/vitals/${latestVitals.id}`, vitalsData);
        } else {
          await api.post(`/api/visit/${patientId}/vitals`, vitalsData);
        }
        toast("Vitals updated", "success");
        await refreshData();
        return { success: true };
      } catch {
        toast("Failed to update vitals", "error");
        return { success: false };
      }
    },
    [patientId, refreshData],
  );

  return {
    addLab,
    editLab,
    addSymptom,
    updateSymptomStatus,
    addInvestigations,
    addReferral,
    uploadDocument,
    updateFollowUp,
    updateVitals,
  };
}

import { useQuery } from "@tanstack/react-query";
import api from "../../services/api";
import { qk } from "../keys";

export const patientMedicineCardPath = (patientId, appointmentId) =>
  `/api/visit/${patientId}/medicine-card.pdf${
    appointmentId ? `?appointment_id=${appointmentId}` : ""
  }`;

const useVisitRead = (queryKey, resource, patientId, appointmentId) =>
  useQuery({
    queryKey,
    queryFn: async () =>
      (
        await api.get(`/api/visit/${patientId}/${resource}`, {
          params: appointmentId ? { appointment_id: appointmentId } : {},
        })
      ).data,
    enabled: !!patientId,
  });

export const usePatientMedicineCard = (patientId, appointmentId) =>
  useVisitRead(
    qk.visit.medicineCard(patientId, appointmentId),
    "medicine-card",
    patientId,
    appointmentId,
  );

export const usePatientPrescription = (patientId, appointmentId) =>
  useVisitRead(
    qk.visit.prescription(patientId, appointmentId),
    "prescription",
    patientId,
    appointmentId,
  );

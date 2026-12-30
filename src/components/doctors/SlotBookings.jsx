import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "../../services/api";
import { qk } from "../../queries/keys";
import LoadingRows from "../giniflow/LoadingRows.jsx";
import { PATIENT_TYPE_LABELS } from "../../../shared/slotCapacity";
import { formatDateTime } from "../../../shared/dateFormat.js";

export default function SlotBookings({ doctorId, date, start }) {
  const id = useId();
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: qk.slotBookings(doctorId, date, start),
    queryFn: async () =>
      (await api.get(`/api/doctors/${doctorId}/slot-bookings/${date}/${start}`)).data.bookings,
    staleTime: 0,
  });

  return (
    <section className="docmgmt-limitsection" aria-labelledby={id}>
      <h3 id={id} className="docmgmt-limitlabel">
        Patients booked{data ? ` (${data.length})` : ""}
      </h3>
      {isPending ? (
        <LoadingRows label="Loading patients…" type="table" rows={2} />
      ) : isError ? (
        <p className="docmgmt-hint" role="alert">
          Could not load the patients.{" "}
          <button type="button" className="docmgmt-linkbtn" onClick={() => refetch()}>
            Try again
          </button>
        </p>
      ) : data.length === 0 ? (
        <p className="docmgmt-hint">No patients are booked in this slot yet.</p>
      ) : (
        <div className="docmgmt-slotpts" role="group" aria-labelledby={id} tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th scope="col">Patient</th>
                <th scope="col">Type</th>
                <th scope="col">Booked by</th>
              </tr>
            </thead>
            <tbody>
              {data.map((b) => (
                <tr key={b.id}>
                  <td>
                    <strong>{b.patient_name || "Name not recorded"}</strong>
                    <small>{b.file_no || "No UHID"}</small>
                  </td>
                  <td>
                    {PATIENT_TYPE_LABELS[b.patient_type]}
                    {b.pending && <small>Waiting for approval</small>}
                  </td>
                  <td>
                    {b.booked_by || "Not recorded"}
                    <small>{formatDateTime(b.booked_at)}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

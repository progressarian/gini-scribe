import { useState } from "react";
import { useChangeToLabOnly } from "../../queries/hooks/useGiniflowJourney";
import ConfirmModal from "../ui/ConfirmModal";
import { requestErrorOf } from "../billing/format";
import { doctorLabel } from "../../../shared/labOnly.js";

const refundNote = (bills) =>
  bills.length
    ? ` The consultation on ${bills.join(", ")} is already billed — refund it on the Bill tab.`
    : "";

export const labOnlyNote = (name, changed) =>
  `${name} is now lab only.${refundNote(changed.consultationBills)}`;

export default function LabOnlyDialog({ arrival, onClose, onNote }) {
  const change = useChangeToLabOnly();
  const [error, setError] = useState("");

  const submit = async () => {
    setError("");
    try {
      onNote(labOnlyNote(arrival.name, await change.mutateAsync(arrival.visitId)));
      onClose();
    } catch (err) {
      setError(requestErrorOf(err, "The visit could not be changed. Try again."));
    }
  };

  return (
    <ConfirmModal
      open
      title="Change this visit to lab only?"
      variant="brand"
      confirmLabel={change.isPending ? "Changing…" : "Change to lab only"}
      busy={change.isPending}
      error={error || null}
      onConfirm={submit}
      onCancel={() => {
        if (!change.isPending) onClose();
      }}
      message={
        <>
          <p style={{ margin: "0 0 8px" }}>
            <strong>
              {[arrival.name, arrival.fileNo, arrival.statusLabel].filter(Boolean).join(" · ")}
            </strong>
          </p>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              {arrival.assignedDoctorName
                ? `They leave ${doctorLabel(arrival.assignedDoctorName)}'s queue and every consultation station.`
                : "They leave every consultation station."}
            </li>
            <li>The lab stops are added, and tests already paid for go to the lab.</li>
            <li>Any consultation fee on a draft bill is removed.</li>
          </ul>
        </>
      }
    />
  );
}

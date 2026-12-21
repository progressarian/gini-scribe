import { useState } from "react";
import { useChangeToLabOnly } from "../../queries/hooks/useGiniflowJourney";
import AppDialog from "../billing/AppDialog";
import { requestErrorOf } from "../billing/format";

const refundNote = (bills) =>
  bills.length
    ? ` The consultation on ${bills.join(", ")} is already billed — refund it on the Bill tab.`
    : "";

export const labOnlyNote = (name, changed) =>
  `${name} is now lab only.${refundNote(changed.consultationBills)}`;

export default function LabOnlyDialog({ arrival, onClose, onNote }) {
  const change = useChangeToLabOnly();
  const [error, setError] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    try {
      onNote(labOnlyNote(arrival.name, await change.mutateAsync(arrival.visitId)));
      onClose();
    } catch (err) {
      setError(requestErrorOf(err, "The visit could not be changed. Try again."));
    }
  };

  return (
    <AppDialog
      title="Change this visit to lab only?"
      subtitle={[arrival.name, arrival.fileNo, arrival.statusLabel].filter(Boolean).join(" · ")}
      error={error}
      busy={change.isPending}
      submitLabel="Change to lab only"
      onSubmit={submit}
      onClose={onClose}
    >
      <ul>
        <li>
          {arrival.assignedDoctorName
            ? `They leave ${arrival.assignedDoctorName}'s queue and every consultation station.`
            : "They leave every consultation station."}
        </li>
        <li>The lab stops are added, and tests already paid for go to the lab.</li>
        <li>Any consultation fee on a draft bill is removed.</li>
      </ul>
    </AppDialog>
  );
}

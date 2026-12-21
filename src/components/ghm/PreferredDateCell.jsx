import LoadDatePicker from "../giniflow/LoadDatePicker.jsx";
import { followUpLoadQuery } from "../../queries/hooks/useFollowUpLoad.js";

export default function PreferredDateCell({
  patientId,
  doctor,
  mode,
  label = "Preferred date",
  ...props
}) {
  return (
    <LoadDatePicker
      {...props}
      label={label}
      mode={mode}
      noun={mode === "online" ? "online follow-up" : "follow-up"}
      loadQuery={(range) => followUpLoadQuery({ ...range, patientId, doctor, mode })}
    />
  );
}

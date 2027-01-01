import { TriangleAlert } from "lucide-react";
import ConfirmModal from "../../ui/ConfirmModal";

export default function BillAgainDialog({
  name,
  warning,
  patientName,
  busy,
  error,
  onConfirm,
  onCancel,
}) {
  return (
    <ConfirmModal
      open={!!name}
      variant="brand"
      icon={TriangleAlert}
      title={`${name} is already billed`}
      message={
        <>
          <p>{warning}</p>
          <p>
            {patientName || "The patient"} will be charged for it again. Continue only if it is
            being done again. Your name and the time are recorded.
          </p>
        </>
      }
      confirmLabel={busy ? "Adding…" : "Bill again"}
      busy={busy}
      error={error}
      onConfirm={onConfirm}
      onCancel={() => {
        if (!busy) onCancel();
      }}
    />
  );
}

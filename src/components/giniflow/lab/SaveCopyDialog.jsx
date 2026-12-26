import ConfirmModal from "../../ui/ConfirmModal";

export default function SaveCopyDialog({
  patient,
  message,
  busy,
  error,
  onSave,
  onSkip,
  onCancel,
}) {
  return (
    <ConfirmModal
      open
      variant="brand"
      title="Already saved. Save it again?"
      message={
        <>
          <p>
            <strong>{patient?.name}</strong>
            {patient?.fileNo ? ` · ${patient.fileNo}` : ""}
          </p>
          <p>{message} Saving again adds a second file. The earlier file stays.</p>
        </>
      }
      confirmLabel={busy ? "Saving…" : "Save again and print"}
      secondaryLabel="Skip and print"
      onSecondary={onSkip}
      busy={busy}
      error={error}
      onConfirm={onSave}
      onCancel={onCancel}
    />
  );
}

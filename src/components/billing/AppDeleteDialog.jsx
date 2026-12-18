import { useState } from "react";
import { toast } from "../../stores/uiStore";
import AppDialog from "./AppDialog";
import { requestErrorOf } from "./format";

export default function AppDeleteDialog({
  title,
  subtitle,
  busy,
  done,
  onDelete,
  onClose,
  children,
}) {
  const [error, setError] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    setError("");
    try {
      await onDelete();
      toast(done, "success");
      onClose();
    } catch (err) {
      setError(requestErrorOf(err, "Could not delete it. Try again."));
    }
  };
  return (
    <AppDialog
      danger
      title={title}
      subtitle={subtitle}
      busy={busy}
      error={error}
      submitLabel="Delete"
      onSubmit={submit}
      onClose={onClose}
    >
      <p className="app-dialog__text">{children}</p>
    </AppDialog>
  );
}

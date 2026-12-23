import { useCallback, useEffect, useRef, useState } from "react";
import ConfirmModal from "../../ui/ConfirmModal";

export default function useUnsavedResults(onClose, patient) {
  const [byForm, setByForm] = useState({});
  const [asking, setAsking] = useState(false);
  const unsaved = Object.values(byForm).flat();
  const latest = useRef(unsaved);
  latest.current = unsaved;

  const onUnsaved = useCallback(
    (form, names) => setByForm((current) => ({ ...current, [form]: names })),
    [],
  );

  const requestClose = useCallback(() => {
    if (latest.current.length) setAsking(true);
    else onClose();
  }, [onClose]);

  const hasUnsaved = unsaved.length > 0;
  useEffect(() => {
    if (!hasUnsaved) {
      setAsking(false);
      return undefined;
    }
    const warn = (e) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsaved]);

  const leaveDialog = (
    <ConfirmModal
      open={asking && hasUnsaved}
      title="Leave without saving?"
      message={
        <>
          <strong>{patient?.name}</strong>
          {patient?.fileNo ? ` (${patient.fileNo})` : ""}
          <br />
          <br />
          Changed but not saved: <strong>{unsaved.join(", ")}</strong>
          <br />
          <br />
          If you leave now, these changes are lost.
        </>
      }
      cancelLabel="Go back and save"
      confirmLabel="Leave without saving"
      onCancel={() => setAsking(false)}
      onConfirm={() => {
        setAsking(false);
        onClose();
      }}
    />
  );

  return { byForm, onUnsaved, requestClose, leaveDialog };
}

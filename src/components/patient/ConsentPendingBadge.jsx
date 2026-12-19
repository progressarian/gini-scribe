import { useState } from "react";
import ConsentDialog from "./ConsentDialog.jsx";

export default function ConsentPendingBadge({ patientId, name, fileNo }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="badge b-amb"
        title="The patient has not been asked for privacy consent yet"
        onClick={() => setOpen(true)}
      >
        Consent not recorded · Ask
      </button>
      {open && (
        <ConsentDialog
          patientId={patientId}
          name={name}
          fileNo={fileNo}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

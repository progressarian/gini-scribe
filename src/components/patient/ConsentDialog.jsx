import { useState } from "react";
import ConfirmModal from "../ui/ConfirmModal.jsx";
import ConsentFields from "./ConsentFields.jsx";
import { useSaveConsents } from "../../queries/hooks/usePatientConsents.js";
import { consentProblems } from "../../../shared/privacyConsent.js";

export default function ConsentDialog({
  patientId,
  name,
  fileNo,
  minor = false,
  initial = {},
  onClose,
}) {
  const [answers, setAnswers] = useState(initial);
  const [errors, setErrors] = useState({});
  const save = useSaveConsents(patientId);

  const submit = async () => {
    const problems = consentProblems(answers, { minor });
    setErrors(problems);
    if (Object.keys(problems).length) return;
    try {
      await save.mutateAsync(answers);
    } catch (e) {
      setErrors(e?.response?.data?.fields || {});
      return;
    }
    onClose();
  };

  return (
    <ConfirmModal
      open
      width={560}
      variant="primary"
      title={`Privacy consent: ${[name, fileNo].filter(Boolean).join(" · ")}`}
      message={
        <div className="consent-dialog">
          <ConsentFields
            value={answers}
            onChange={(next) => {
              setAnswers(next);
              setErrors({});
            }}
            errors={errors}
            disabled={save.isPending}
          />
        </div>
      }
      confirmLabel={save.isPending ? "Saving…" : "Save answers"}
      busy={save.isPending}
      error={
        save.isError
          ? save.error?.response?.data?.error || "Could not save the answers. Try again."
          : null
      }
      onConfirm={submit}
      onCancel={onClose}
    />
  );
}

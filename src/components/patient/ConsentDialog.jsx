import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import PatientDialogShell, { PatientDialogLayer } from "../flow/PatientDialogShell.jsx";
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

  const saveError = save.isError
    ? save.error?.response?.data?.error || "Could not save the answers. Try again."
    : null;

  return (
    <PatientDialogLayer>
      <PatientDialogShell
        title="Privacy consent"
        subtitle={[name, fileNo && `File ${fileNo}`].filter(Boolean).join(" · ")}
        icon={ShieldCheck}
        onClose={onClose}
        busy={save.isPending}
        onSubmit={submit}
        footer={
          <>
            <span className="patient-dialog__required-note">
              <span aria-hidden="true">*</span> Required
            </span>
            <button
              type="button"
              className="patient-dialog__btn patient-dialog__btn--ghost"
              onClick={onClose}
              disabled={save.isPending}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="patient-dialog__btn patient-dialog__btn--primary"
              disabled={save.isPending}
            >
              {save.isPending ? "Saving…" : "Save answers"}
            </button>
          </>
        }
      >
        <ConsentFields
          value={answers}
          onChange={(next) => {
            setAnswers(next);
            setErrors({});
          }}
          errors={errors}
          disabled={save.isPending}
        />
        {saveError && (
          <p className="patient-dialog__notice patient-dialog__notice--error" role="alert">
            {saveError}
          </p>
        )}
      </PatientDialogShell>
    </PatientDialogLayer>
  );
}

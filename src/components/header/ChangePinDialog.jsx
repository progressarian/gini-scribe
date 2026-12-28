import { useCallback, useState } from "react";
import { KeyRound } from "lucide-react";
import api from "../../services/api";
import { toast } from "../../stores/uiStore";
import { digitsOnly, pinProblem } from "../../lib/pin";
import ConfirmModal from "../ui/ConfirmModal";
import FormField from "../ui/FormField";

const EMPTY = { current: "", pin: "", again: "" };

const FIELDS = [
  { key: "current", label: "Current PIN", autoComplete: "current-password" },
  { key: "pin", label: "New PIN", autoComplete: "new-password" },
  { key: "again", label: "Confirm new PIN", autoComplete: "new-password" },
];

export default function ChangePinDialog({ onClose }) {
  const [values, setValues] = useState(EMPTY);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const complete = FIELDS.every(({ key }) => values[key]);

  const cancel = useCallback(() => {
    if (!saving) onClose();
  }, [saving, onClose]);

  const save = async () => {
    if (saving || !complete) return;
    const problem = pinProblem(values.pin, values.again);
    setError(problem);
    if (problem) return;
    setSaving(true);
    try {
      await api.put(
        "/api/auth/pin",
        { current_pin: values.current, pin: values.pin },
        { silentError: true },
      );
      toast("Your PIN was changed. Use the new PIN next time you log in.", "success");
      onClose();
    } catch (err) {
      setError(err?.response?.data?.error || "The PIN could not be changed. Please try again.");
      setSaving(false);
    }
  };

  return (
    <ConfirmModal
      open
      title="Change PIN"
      icon={KeyRound}
      variant="brand"
      width={360}
      confirmLabel={saving ? "Saving…" : "Change PIN"}
      confirmDisabled={!complete}
      busy={saving}
      error={error ? <span role="alert">{error}</span> : null}
      onConfirm={save}
      onCancel={cancel}
      message={
        <form
          className="hdr-pin"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          {FIELDS.map(({ key, label, autoComplete }, index) => (
            <FormField key={key} label={label} required>
              <input
                type="password"
                inputMode="numeric"
                autoComplete={autoComplete}
                autoFocus={index === 0}
                maxLength={key === "current" ? undefined : 4}
                value={values[key]}
                disabled={saving}
                onChange={(e) => {
                  const typed = e.target.value;
                  setValues((was) => ({
                    ...was,
                    [key]: key === "current" ? typed : digitsOnly(typed),
                  }));
                  setError(null);
                }}
              />
            </FormField>
          ))}
          <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
        </form>
      }
    />
  );
}

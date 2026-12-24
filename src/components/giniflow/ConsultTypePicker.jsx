import { useState } from "react";
import ConfirmModal from "../ui/ConfirmModal";
import OptionCards from "../ui/OptionCards";
import { requestErrorOf } from "../billing/format";
import { DESK_CONSULT_CHOICES } from "../../../shared/directConsult.js";
import "./consultTypePicker.css";

const labelOf = (choice) =>
  DESK_CONSULT_CHOICES.find((c) => c.value === choice)?.label || "No Chief step";

const describe = (choice, chiefName) =>
  choice === "chief"
    ? `Seen by the Chief Endocrinologist (${chiefName}) only.`
    : "Chief Endocrinologist first, then a second consultant.";

const OUTCOME = {
  chief: "They will see only the Chief Endocrinologist. Any second-consultant stop is removed.",
  both: "They will see the Chief Endocrinologist first, then a second consultant.",
};

const listOf = (names) =>
  names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];

export function consultTypeWarning(choice, { patientName, chiefName, otherDoctors = [] }) {
  if (!DESK_CONSULT_CHOICES.some((c) => c.value === choice))
    return `${patientName} is booked with ${chiefName}, but their journey has no Chief Endocrinologist step. Choose Chief Consultant Only or Both.`;
  if (choice === "both" && !otherDoctors.length)
    return `${chiefName} is ${patientName}'s only booking today. Choose Both only if they will also see another consultant.`;
  if (choice === "chief" && otherDoctors.length)
    return `${patientName} is also booked with ${listOf(otherDoctors)} today. Choose Both if they should see them as well.`;
  return null;
}

export default function ConsultTypePicker({
  value,
  onChange,
  patient,
  chiefName,
  disabled = false,
  lockedNote = null,
  unavailable = [],
  hint = `Set from the booking with ${chiefName}. Change it only if this patient's plan is different.`,
}) {
  const [asking, setAsking] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const who = `${patient.name}${patient.fileNo ? ` (${patient.fileNo})` : ""}`;
  const context = { patientName: patient.name, chiefName, otherDoctors: patient.otherDoctors };
  const warning = consultTypeWarning(value, context);
  const askingWarning = asking ? consultTypeWarning(asking, context) : null;

  const close = () => {
    setAsking(null);
    setError("");
  };

  const confirm = async () => {
    setSaving(true);
    setError("");
    try {
      await onChange(asking);
      setAsking(null);
    } catch (e) {
      setError(requestErrorOf(e, "Could not change the consultation type"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ctype">
      <OptionCards
        legend="Consultation type"
        hint={hint}
        options={DESK_CONSULT_CHOICES.map((c) => ({
          value: c.value,
          label: c.label,
          description: describe(c.value, chiefName),
          disabled: unavailable.includes(c.value),
        }))}
        value={value}
        onSelect={setAsking}
        disabled={disabled || Boolean(lockedNote) || saving}
      />
      {lockedNote && <p className="ctype__note">{lockedNote}</p>}
      {!lockedNote && warning && (
        <p className="ctype__warn" role="status">
          <strong>Check:</strong> {warning}
        </p>
      )}
      <ConfirmModal
        open={Boolean(asking)}
        title="Change consultation type?"
        variant="brand"
        confirmLabel={saving ? "Changing…" : `Change to ${labelOf(asking)}`}
        busy={saving}
        error={error || null}
        onCancel={() => {
          if (!saving) close();
        }}
        onConfirm={confirm}
        message={
          <>
            <dl className="ctype-ask">
              <dt>Patient</dt>
              <dd>
                <strong>{who}</strong>
              </dd>
              <dt>Now</dt>
              <dd>{labelOf(value)}</dd>
              <dt>Change to</dt>
              <dd className="ctype-ask__next">{labelOf(asking)}</dd>
            </dl>
            <p className="ctype-ask__outcome">{OUTCOME[asking]}</p>
            {askingWarning && (
              <p className="ctype__warn">
                <strong>Check before you confirm:</strong> {askingWarning}
              </p>
            )}
          </>
        }
      />
    </div>
  );
}

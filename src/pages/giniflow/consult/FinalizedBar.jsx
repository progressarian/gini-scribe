import { AmendedNote, EditPrescriptionButton } from "./ConsultEditBar";
import "./finalizedBar.css";

const stateText = (consult) => {
  if (consult.editing) {
    return `${consult.editing.name || "Another doctor"} is editing this prescription now.`;
  }
  if (consult.canEdit) {
    return "Missed something? Edit the medicines — the patient stays where they are, and the new prescription replaces this one when you save.";
  }
  if (!consult.scribeRx) {
    return "This prescription was not written in Scribe — change it in HealthRay.";
  }
  if (consult.newerPrescription) {
    return "A newer prescription exists for this patient — make the change in the latest visit.";
  }
  if (consult.isToday || consult.testsOptional) {
    return "Only the consultant or Chief who saw this patient can edit it.";
  }
  return "Only today's consultations can be edited — correct older ones on the patient's chart.";
};

export default function FinalizedBar({
  visitId,
  consult,
  onToast,
  onEditOpened,
  onPrint,
  onBack,
  printing,
}) {
  return (
    <section className="fin-top fin-done" aria-label="Finalized prescription">
      <div>
        <strong>✓ Finalized</strong>
        <span className="fin-gap">{stateText(consult)}</span>
        <AmendedNote amendedAt={consult.amendedAt} />
      </div>
      <div className="fin-top-acts">
        <button type="button" className="btn btn-g" onClick={onBack}>
          Back to patients
        </button>
        <button type="button" className="btn btn-g" disabled={printing} onClick={onPrint}>
          {printing ? "Preparing…" : "🖨 Print prescription"}
        </button>
        {consult.canEdit && (
          <EditPrescriptionButton visitId={visitId} onToast={onToast} onOpened={onEditOpened} />
        )}
      </div>
    </section>
  );
}

import { CircleCheck, Printer } from "lucide-react";
import Ico from "../../../components/giniflow/Ico";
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
  return "Only the consultant or Chief who saw this patient can edit it.";
};

export default function FinalizedBar({
  visitId,
  consult,
  onToast,
  onEditOpened,
  onPrint,
  printing,
}) {
  return (
    <section className="fin-top fin-done" aria-label="Finalized prescription">
      <div>
        <strong>
          <Ico as={CircleCheck} size={15} /> Finalized
        </strong>
        <span className="fin-gap">{stateText(consult)}</span>
        <AmendedNote amendedAt={consult.amendedAt} />
      </div>
      <div className="fin-top-acts">
        <button type="button" className="btn btn-g" disabled={printing} onClick={onPrint}>
          <Ico as={Printer} size={13} /> {printing ? "Preparing…" : "Print prescription"}
        </button>
        {consult.canEdit && (
          <EditPrescriptionButton visitId={visitId} onToast={onToast} onOpened={onEditOpened} />
        )}
      </div>
    </section>
  );
}

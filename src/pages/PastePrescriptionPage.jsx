import { useState } from "react";
import { Link } from "react-router-dom";
import { CircleCheck, ClipboardPaste } from "lucide-react";
import { requestErrorOf } from "../components/billing/format";
import Ico from "../components/giniflow/Ico";
import StationBar from "../components/giniflow/StationBar";
import Field from "../components/pastedVisit/Field";
import ReviewForm from "../components/pastedVisit/ReviewForm";
import { useReadPastedVisit } from "../queries/hooks/usePastedVisit";
import { fmtDate } from "../utils/helpers";
import "../styles/flow.css";
import "../styles/giniflow-station.css";
import "../components/giniflow/reception/reception.css";
import "./billing/billing.css";
import "./billing/billingCounter.css";
import "./PastePrescriptionPage.css";
import TextArea from "../components/ui/TextArea.jsx";
import { doctorLabel } from "../../shared/labOnly.js";

const MIN_LENGTH = 40;

function PasteCard({ text, onChange, onRead, reading, error }) {
  const submit = (e) => {
    e.preventDefault();
    onRead();
  };
  return (
    <form className="bc-card pv-paste" onSubmit={submit}>
      <h2 className="bc-card__heading">Paste the prescription</h2>
      <Field
        label="Prescription text"
        required
        hint="Paste the whole prescription, including the patient line at the top."
        error={error}
      >
        <TextArea
          className="bc-field__in"
          rows={18}
          value={text}
          disabled={reading}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
      <button
        type="submit"
        className="st-btn pv-primary"
        disabled={reading || text.trim().length < MIN_LENGTH}
      >
        {reading ? "Reading prescription…" : "Read prescription"}
      </button>
    </form>
  );
}

function SavedCard({ saved, onAnother }) {
  return (
    <section className="bc-card pv-saved" role="status">
      <CircleCheck size={22} aria-hidden="true" />
      <div>
        <h2 className="bc-card__heading">
          {saved.updated ? "Visit updated" : "Appointment created"}
        </h2>
        <p>
          <strong>{saved.patient.name}</strong> ({saved.patient.file_no || "no patient ID"}),{" "}
          {fmtDate(saved.visit_date)} with {doctorLabel(saved.doctorName)}
        </p>
        <p className="bc-hint">
          {saved.labs_saved} test results added
          {saved.labs_corrected ? `, ${saved.labs_corrected} corrected` : ""}
          {saved.labs_skipped ? `, ${saved.labs_skipped} already on file` : ""}.{" "}
          {saved.medicines_current
            ? "Current medicines updated."
            : "Medicines kept in this visit's history only."}
          {saved.medicines_stopped
            ? ` ${saved.medicines_stopped} no longer on the prescription stopped.`
            : ""}
        </p>
        <div className="pv-saved__actions">
          <button type="button" className="st-btn pv-primary" onClick={onAnother}>
            Paste another
          </button>
          <Link
            className="st-btn st-btn-g"
            to={`/visit?patient=${saved.patient_id}&appt=${saved.appointment_id}`}
          >
            Open patient visit
          </Link>
        </div>
      </div>
    </section>
  );
}

export default function PastePrescriptionPage() {
  const [text, setText] = useState("");
  const [saved, setSaved] = useState(null);
  const read = useReadPastedVisit();

  const startAgain = () => {
    setText("");
    setSaved(null);
    read.reset();
  };

  return (
    <div className="gf rec-room pv-page">
      <StationBar
        icon={<Ico as={ClipboardPaste} size={16} />}
        title="Paste prescription"
        sub="Add a past visit to a patient's record"
        failed={read.isError}
        showStations={false}
      />
      <div className="bc-main">
        <div className="bc-detail">
          {saved ? (
            <SavedCard saved={saved} onAnother={startAgain} />
          ) : read.data ? (
            <ReviewForm result={read.data} onSaved={setSaved} onBack={() => read.reset()} />
          ) : (
            <PasteCard
              text={text}
              onChange={setText}
              onRead={() => read.mutate(text)}
              reading={read.isPending}
              error={
                read.isError
                  ? requestErrorOf(read.error, "The prescription could not be read")
                  : undefined
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}

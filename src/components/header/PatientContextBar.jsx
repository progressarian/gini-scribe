import { Save, SaveAll, X } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import usePatientStore from "../../stores/patientStore";
import useUiStore, { toast } from "../../stores/uiStore";
import useVisitStore from "../../stores/visitStore";
import "./header.css";

function PatientChip({ patient, dbPatientId, onClear }) {
  return (
    <div className="patient-bar patient-bar--inline">
      <div className="patient-bar__avatar">{patient.name.charAt(0).toUpperCase()}</div>
      <div className="patient-bar__info">
        <span className="patient-bar__name">{patient.name}</span>
        <span className="patient-bar__age">
          {patient.age}Y/{patient.sex?.charAt(0)}
        </span>
        {patient.fileNo && <span className="patient-bar__fileno">{patient.fileNo}</span>}
        {patient.phone && <span className="patient-bar__phone">{patient.phone}</span>}
      </div>
      {dbPatientId && <span className="patient-bar__db-id">DB #{dbPatientId}</span>}
      <button
        type="button"
        className="patient-bar__clear"
        title="Deselect this patient"
        aria-label={`Deselect ${patient.name}`}
        onClick={onClear}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  );
}

export default function PatientContextBar() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { patient, dbPatientId, newPatient } = usePatientStore();
  const { visitActive, saveDraft } = useVisitStore();
  const { saveStatus, draftSaved, saveConsultation } = useUiStore();

  if (!patient.name && !saveStatus && !draftSaved) return null;

  const clearPatient = () => {
    if (
      visitActive &&
      !window.confirm(
        `A visit is in progress for ${patient.name}. Deselect anyway? Unsaved consultation work will be cleared.`,
      )
    ) {
      return;
    }
    newPatient();
    toast("Patient deselected", "success", 2000);
  };

  const saveAndNew = async (event) => {
    const newTab = event.metaKey || event.ctrlKey || event.shiftKey;
    await saveConsultation();
    newPatient();
    if (newTab) window.open("/", "_blank", "noopener,noreferrer");
    else navigate("/");
  };

  return (
    <section className="patient-context no-print" aria-label="Loaded patient">
      {patient.name && pathname !== "/dashboard" ? (
        <PatientChip patient={patient} dbPatientId={dbPatientId} onClear={clearPatient} />
      ) : null}
      <div className="patient-context__end">
        {draftSaved ? <span className="header__draft">{draftSaved}</span> : null}
        {saveStatus ? (
          <span
            className={`header__save-status header__save-status--${saveStatus.includes("✅") ? "success" : "pending"}`}
          >
            {saveStatus}
          </span>
        ) : null}
        {patient.name ? (
          <>
            <button
              type="button"
              className="patient-context__btn"
              onClick={() => {
                saveDraft();
                toast("Draft saved", "success", 2000);
              }}
            >
              <Save size={14} aria-hidden="true" /> Draft
            </button>
            <button
              type="button"
              className="patient-context__btn patient-context__btn--primary"
              onClick={saveAndNew}
            >
              <SaveAll size={14} aria-hidden="true" /> Save & New
            </button>
          </>
        ) : null}
      </div>
    </section>
  );
}

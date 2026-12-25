import { useState } from "react";
import { CheckCheck, CirclePause, MousePointerClick, Pill, Save } from "lucide-react";
import FlowPanel from "../flow/FlowPanel";
import { requestErrorOf } from "../billing/format";
import LoadFailed from "../billing/reportView/LoadFailed";
import { initialOf } from "../chat/chatText";
import Ico from "../giniflow/Ico";
import LoadingRows from "../giniflow/LoadingRows";
import LabSection, { LabEmpty } from "../giniflow/lab/LabSection";
import { usePatientCollection, useSaveCollection } from "../../queries/hooks/useMedicineCollection";
import { toast } from "../../stores/uiStore";
import MedicineRow from "./MedicineRow";
import { doctorLabel } from "../../../shared/labOnly.js";

const savedMarks = (medicines) =>
  Object.fromEntries(
    medicines
      .filter(({ status }) => status)
      .map(({ medication_id, status, reason, qty_note }) => [
        medication_id,
        { status, reason: reason || "", qty_note: qty_note || "" },
      ]),
  );

const lacksReason = (mark) => mark?.status && mark.status !== "given" && !mark.reason;

function MarkMedicines({ patient, date, medicines, blockedReason }) {
  const [marks, setMarks] = useState(() => savedMarks(medicines));
  const [checked, setChecked] = useState(false);
  const save = useSaveCollection();
  const marked = medicines.filter(({ medication_id }) => marks[medication_id]?.status).length;
  const locked = Boolean(blockedReason) || save.isPending;

  const change = (id, patch) => setMarks((all) => ({ ...all, [id]: { ...all[id], ...patch } }));

  const markAllGiven = () =>
    setMarks(
      Object.fromEntries(
        medicines.map(({ medication_id }) => [
          medication_id,
          { status: "given", reason: "", qty_note: "" },
        ]),
      ),
    );

  const submit = async (e) => {
    e.preventDefault();
    setChecked(true);
    const items = medicines
      .filter(({ medication_id }) => marks[medication_id]?.status)
      .map(({ medication_id }) => {
        const { status, reason, qty_note } = marks[medication_id];
        return { medication_id, status, reason: reason || null, qty_note: qty_note || null };
      });
    if (items.some(lacksReason)) {
      toast("Choose a reason for every medicine that is partial or not given", "warn");
      return;
    }
    try {
      const { journey } = await save.mutateAsync({ patientId: patient.patient_id, date, items });
      setChecked(false);
      toast(
        `${patient.patient_name}: collection saved${journey === "stamped" ? " · Rx station marked done" : ""}`,
        "success",
      );
    } catch (error) {
      toast(requestErrorOf(error, "Could not save the collection"), "error");
    }
  };

  return (
    <form onSubmit={submit}>
      <div className="mcol-tools">
        <span>
          {marked} of {medicines.length} marked
        </span>
        <button type="button" className="mreq-btn" disabled={locked} onClick={markAllGiven}>
          <Ico as={CheckCheck} /> Mark all given
        </button>
      </div>
      <ul className="mcol-meds">
        {medicines.map((medicine) => {
          const mark = marks[medicine.medication_id] || {};
          return (
            <MedicineRow
              key={medicine.medication_id}
              medicine={medicine}
              mark={mark}
              disabled={locked}
              reasonMissing={checked && Boolean(lacksReason(mark))}
              onMark={(patch) => change(medicine.medication_id, patch)}
            />
          );
        })}
      </ul>
      <div className="mcol-save">
        <button type="submit" className="mreq-btn mreq-btn--primary" disabled={locked || !marked}>
          <Ico as={Save} /> {save.isPending ? "Saving…" : "Save collection"}
        </button>
      </div>
    </form>
  );
}

function PatientMedicines({ patient, date }) {
  const query = usePatientCollection(patient.patient_id, date);
  const medicines = query.data?.medicines || [];
  const blockedReason = query.data?.blocked_reason;
  const details = [
    patient.file_no && `File ${patient.file_no}`,
    patient.phone,
    doctorLabel(patient.doctor_name),
  ].filter(Boolean);
  return (
    <LabSection
      className="ar-col mreq-patient"
      iconNode={initialOf(patient.patient_name)}
      tone="amber"
      title={
        <>
          <span className="mreq-patient__name">{patient.patient_name}</span>
          <span className="mreq-patient__meta">{details.join(" · ")}</span>
        </>
      }
      count={query.data ? medicines.length : undefined}
    >
      {query.isLoading ? (
        <LoadingRows label="Loading medicines" rows={5} />
      ) : !query.data ? (
        <LoadFailed title="Unable to load medicines" error={query.error} onRetry={query.refetch} />
      ) : (
        <>
          {blockedReason ? (
            <p className="mcol-blocked" role="status">
              <Ico as={CirclePause} /> {blockedReason}
            </p>
          ) : null}
          <div className="mcol-flow">
            <FlowPanel
              patientDbId={patient.patient_id}
              fileNo={patient.file_no}
              roleHint="pharmacy"
            />
          </div>
          {medicines.length ? (
            <MarkMedicines
              patient={patient}
              date={date}
              medicines={medicines}
              blockedReason={blockedReason}
            />
          ) : (
            <LabEmpty icon={Pill} title="No current medicines for this patient" />
          )}
        </>
      )}
    </LabSection>
  );
}

export default function CollectionPanel({ patient, date }) {
  if (patient)
    return <PatientMedicines key={`${patient.patient_id}-${date}`} patient={patient} date={date} />;
  return (
    <LabSection className="ar-col" icon={Pill} tone="muted" title="Medicines">
      <LabEmpty icon={MousePointerClick} title="Select a patient">
        Their medicines open here. Mark each one given, partial or not given.
      </LabEmpty>
    </LabSection>
  );
}

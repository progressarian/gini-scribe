import BlockedBadge from "../ui/BlockedBadge";
import { PatientRow } from "../giniflow/lab/LabCards";
import { countOf } from "../giniflow/lab/labDisplay";
import { doctorLabel } from "../../../shared/labOnly.js";

const showDate = (date) =>
  date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });

const visitDay = (value) => showDate(new Date(`${String(value).slice(0, 10)}T12:00:00+05:30`));

export default function FindPatientRow({ patient, block, canBlock, onOpen, onBlock, onFamily }) {
  const age = patient.current_age ?? patient.age;
  const visits = Number(patient.visit_count) || 0;
  return (
    <PatientRow
      row={{ patientId: patient.id, name: patient.name, fileNo: patient.file_no }}
      opensDialog={false}
      onOpen={onOpen && (() => onOpen(patient))}
      tags={
        <span className="find__tag">
          <BlockedBadge block={block} size="sm" />
        </span>
      }
      meta={[
        [age != null && `${age}Y`, patient.sex?.charAt(0)].filter(Boolean).join("/"),
        patient.phone,
        patient.created_at && `Registered ${showDate(new Date(patient.created_at))}`,
      ]}
      side={
        <>
          <span className="find__visits">{countOf(visits, "visit")}</span>
          {patient.last_visit && (
            <span className="find__last">
              {[
                "Last",
                visitDay(patient.last_visit),
                patient.last_doctor && `· ${doctorLabel(patient.last_doctor)}`,
              ]
                .filter(Boolean)
                .join(" ")}
            </span>
          )}
          {canBlock && (
            <span className="find__acts">
              <button
                type="button"
                className="st-btn st-btn-blu"
                title="Family members on this phone's app account"
                onClick={() => onFamily(patient)}
              >
                Family
              </button>
              {!block?.blocked && (
                <button
                  type="button"
                  className="st-btn st-btn-red"
                  title="Block this patient"
                  onClick={() => onBlock(patient)}
                >
                  Block
                </button>
              )}
            </span>
          )}
        </>
      }
    >
      {patient.diagnosis_labels && (
        <div className="find__diagnosis" title={patient.diagnosis_labels}>
          {patient.diagnosis_labels}
        </div>
      )}
    </PatientRow>
  );
}

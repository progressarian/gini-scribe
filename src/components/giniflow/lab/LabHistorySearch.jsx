import { useState } from "react";
import { ChevronDown, ChevronRight, FileText, History, Printer } from "lucide-react";
import {
  LAB_SEARCH_MIN,
  labReportHref,
  reportHref,
  useLabPatientHistory,
  useLabPatientSearch,
} from "../../../queries/hooks/useGiniflowLab";
import { PdfButton } from "../../billing/counter/PdfViewer";
import Ico from "../Ico";
import LoadingRows from "../LoadingRows";
import LabSection from "./LabSection";
import { ageSex, countOf, minutesBetween, reportTitle, waitText } from "./labDisplay";
import "./LabHistorySearch.css";

const dayText = (day) =>
  day
    ? new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "No date";

function Failed({ children, onRetry }) {
  return (
    <p className="lab-hist__note" role="alert">
      {children}{" "}
      <button type="button" className="st-btn st-btn-g" onClick={onRetry}>
        Try again
      </button>
    </p>
  );
}

function ReportButtons({ record, patient, onViewReport }) {
  const title = reportTitle(record.title || "Lab report", patient);
  const fileOnly = !record.docId && record.hasReport && record.orderId;
  return (
    <div className="lab-hist__acts">
      {record.docId && (
        <button
          type="button"
          className="st-btn st-btn-tl"
          onClick={() => onViewReport({ id: record.docId, title, doc_type: "lab_report" })}
        >
          <Ico as={FileText} /> View report
        </button>
      )}
      {fileOnly && (
        <a
          className="st-btn st-btn-tl"
          href={reportHref(record.orderId)}
          target="_blank"
          rel="noreferrer"
        >
          <Ico as={FileText} /> View report
        </a>
      )}
      {record.hasValues && (
        <PdfButton
          className="st-btn st-btn-g"
          href={labReportHref({ orderId: record.orderId, caseNo: record.caseNo })}
          title={title}
          fileName="lab-report.pdf"
        >
          <Ico as={Printer} /> Print values
        </PdfButton>
      )}
      {!record.hasReport && !record.hasValues && (
        <span className="lab-hist__none">No report yet</span>
      )}
    </div>
  );
}

function HistoryRecord({ record, patient, onViewReport }) {
  const took = minutesBetween(record.collectedAt, record.resultsAt);
  return (
    <li className="lab-hist__rec">
      <div className="lab-hist__main">
        <div className="lab-hist__line">
          <strong>{dayText(record.day)}</strong>
          {record.labNo && <span className="badge b-ink">Lab no. {record.labNo}</span>}
          <span className={`badge ${record.done ? "b-grn" : "b-pu"}`}>{record.status}</span>
          {record.paymentPending && <span className="badge b-amb">Payment pending</span>}
          {took !== null && (
            <span className="lab-hist__sub">{waitText(took)} collection to result</span>
          )}
        </div>
        <p className="lab-hist__tests">
          {record.title || record.tests.join(" · ") || "No tests listed"}
        </p>
      </div>
      <ReportButtons record={record} patient={patient} onViewReport={onViewReport} />
    </li>
  );
}

function PatientHistory({ patient, onViewReport }) {
  const { data, isLoading, isError, refetch } = useLabPatientHistory(patient.id);
  if (isLoading)
    return <LoadingRows type="lines" label={`Loading lab history of ${patient.name}`} />;
  if (isError) return <Failed onRetry={refetch}>Unable to load the lab history.</Failed>;
  if (!data.records.length)
    return <p className="lab-hist__note">No lab tests or reports for this patient yet.</p>;
  return (
    <>
      <ul className="lab-hist__recs">
        {data.records.map((record) => (
          <HistoryRecord
            key={record.key}
            record={record}
            patient={patient}
            onViewReport={onViewReport}
          />
        ))}
      </ul>
      {data.more && (
        <p className="lab-hist__note">Showing the latest {data.records.length} records.</p>
      )}
    </>
  );
}

function PatientResult({ patient, open, onToggle, onViewReport }) {
  return (
    <li className="lab-hist__pt">
      <button type="button" className="lab-hist__head" aria-expanded={open} onClick={onToggle}>
        <Ico as={open ? ChevronDown : ChevronRight} />
        <span className="lab-hist__who">
          <strong>{patient.name}</strong>
          <span className="lab-hist__sub">
            {[
              ageSex(patient),
              patient.fileNo && `File ${patient.fileNo}`,
              patient.refNo && patient.refNo !== patient.fileNo && `Ref ${patient.refNo}`,
              patient.phone,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        <span className="lab-hist__sub">
          {patient.records
            ? `${countOf(patient.records, "lab record")} · last ${dayText(patient.lastDay)}`
            : "No lab records"}
        </span>
      </button>
      {open && (
        <div className="lab-hist__body">
          <PatientHistory patient={patient} onViewReport={onViewReport} />
        </div>
      )}
    </li>
  );
}

export default function LabHistorySearch({ term, onViewReport }) {
  const [picked, setPicked] = useState(null);
  const { data, isLoading, isError, refetch } = useLabPatientSearch(term);
  if (term.trim().length < LAB_SEARCH_MIN) return null;
  const patients = data?.patients || [];
  const openId = picked ?? (patients.length === 1 ? patients[0].id : null);
  return (
    <LabSection
      icon={History}
      tone="all"
      title="All dates — patients and old reports"
      count={isLoading || isError ? "…" : `${patients.length}${data?.more ? "+" : ""}`}
    >
      {isLoading ? (
        <LoadingRows rows={3} label="Searching all patients" />
      ) : isError ? (
        <Failed onRetry={refetch}>Unable to search patients.</Failed>
      ) : !patients.length ? (
        <p className="lab-hist__note">
          No patient matches “{term.trim()}”. Check the name, file number, ref number or phone.
        </p>
      ) : (
        <>
          <ul className="lab-hist">
            {patients.map((patient) => (
              <PatientResult
                key={patient.id}
                patient={patient}
                open={openId === patient.id}
                onToggle={() => setPicked(openId === patient.id ? 0 : patient.id)}
                onViewReport={onViewReport}
              />
            ))}
          </ul>
          {data.more && (
            <p className="lab-hist__note">More patients match. Type more to narrow the list.</p>
          )}
        </>
      )}
    </LabSection>
  );
}

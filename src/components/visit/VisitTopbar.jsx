import { memo, useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ClipboardPaste,
  Clock,
  Eye,
  FileClock,
  FileText,
  Pill,
  Printer,
  Sparkles,
  CircleCheck,
} from "lucide-react";
import Ico from "../giniflow/Ico";
import StationBar from "../giniflow/StationBar";
import { avatarColour, initials } from "../giniflow/lab/labDisplay";
import BlockedBadge from "../ui/BlockedBadge";
import { usePatientBlock } from "../../queries/hooks/usePatientBlocks";
import { allergyLine } from "../../../shared/giniflowAllergy";
import { doctorLabel } from "../../../shared/labOnly.js";
import { fmtDate } from "./helpers";
import "../../styles/giniflow-station.css";

const STATUS = {
  seen: { label: "Seen", tone: "ss-g" },
  completed: { label: "Seen", tone: "ss-g" },
  in_visit: { label: "In Visit", tone: "ss-p" },
  checkedin: { label: "Checked In", tone: "ss-b" },
  prepped: { label: "Ready", tone: "ss-b" },
  no_show: { label: "No Show", tone: "ss-n" },
};
const PENDING = { label: "Pending", tone: "ss-n" };
const PAST_PREP = ["in_visit", "seen", "completed", "no_show"];
const ALLERGY_TONE = { red: "ss-r", grn: "ss-g" };

const isPrepDone = (steps) =>
  Boolean(steps?.biomarkers && steps.compliance && steps.categorized && steps.assigned);

const statusOf = (appointment) => {
  const status = appointment?.status;
  if (!status) return null;
  return !PAST_PREP.includes(status) && isPrepDone(appointment.prep_steps) ? "prepped" : status;
};

const minutesFrom = (startIso) =>
  Math.max(0, Math.floor((Date.now() - new Date(startIso).getTime()) / 60000));

const InClinicTimer = memo(function InClinicTimer({ startIso }) {
  const [mins, setMins] = useState(() => minutesFrom(startIso));
  useEffect(() => {
    setMins(minutesFrom(startIso));
    const id = setInterval(() => setMins(minutesFrom(startIso)), 60000);
    return () => clearInterval(id);
  }, [startIso]);
  return (
    <span className="ss-badge ss-a">
      <Ico as={Clock} size={12} /> In clinic{" "}
      {mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins} min`}
    </span>
  );
});

function PrintMenu({ onPrintRx, onPrintMedCard, onPrintBoth }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const buttonRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onOutside = (e) => {
      if (!wrapRef.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const items = [
    { label: "Prescription", icon: FileText, print: onPrintRx },
    { label: "Medicine Card", icon: Pill, print: onPrintMedCard },
    { label: "Both", icon: Printer, print: onPrintBoth },
  ];

  return (
    <div className="vp-print" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="station-bar-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      >
        <Ico as={Printer} /> Print <Ico as={ChevronDown} size={12} />
      </button>
      {open && (
        <div role="menu" aria-label="Print" className="vp-print__menu">
          {items.map(({ label, icon, print }) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              className="vp-print__item"
              onClick={() => {
                print?.();
                setOpen(false);
              }}
            >
              <Ico as={icon} /> {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function PatientCard({ patient, appointment, latestVitals, visitStart }) {
  const { block } = usePatientBlock(patient.id);
  const allergy = allergyLine(patient);
  const status = statusOf(appointment);
  const shown = status && (STATUS[status] || PENDING);
  const meta = [
    [patient.age && `${patient.age}y`, patient.sex].filter(Boolean).join(" / "),
    `ID ${patient.file_no || `P-${patient.id}`}`,
    patient.phone,
    patient.blood_group && `Blood group ${patient.blood_group}`,
  ];
  return (
    <section className="vp-patient" aria-label="Patient">
      <span
        className="vp-patient__av"
        style={{ background: avatarColour(patient.id) }}
        aria-hidden="true"
      >
        {initials(patient.name)}
      </span>
      <div className="vp-patient__who">
        <h2 className="vp-patient__name">
          {patient.name}
          <BlockedBadge block={block} size="sm" />
        </h2>
        <p className="vp-patient__meta">{meta.filter(Boolean).join(" · ")}</p>
      </div>
      <div className="vp-patient__tags">
        <span className={`ss-badge ${ALLERGY_TONE[allergy.tone] || "ss-a"}`}>
          Allergies: {allergy.text}
        </span>
        {shown && <span className={`ss-badge ${shown.tone}`}>{shown.label}</span>}
        {status === "checkedin" && latestVitals && (
          <span className="ss-badge ss-g">Vitals done</span>
        )}
        {visitStart && <InClinicTimer startIso={visitStart} />}
      </div>
    </section>
  );
}

const VisitTopbar = memo(function VisitTopbar({
  patient,
  doctor,
  summary,
  latestVitals,
  onToggleAI,
  onEndVisit,
  onPasteNotes,
  onPrintRx,
  onPrintMedCard,
  onPrintBoth,
  onOpenHistory,
  visitStart,
  appointment,
}) {
  const sub = [
    doctorLabel(doctor?.name) || "Doctor",
    `Visit #${summary.totalVisits}`,
    fmtDate(new Date().toISOString().split("T")[0]),
  ].join(" · ");
  return (
    <>
      <div className="gf gf-layer">
        <StationBar
          icon={<Ico as={Eye} size={16} />}
          title="Visit"
          sub={sub}
          showStations={false}
          tools={
            <>
              <button type="button" className="station-bar-btn" onClick={onOpenHistory}>
                <Ico as={FileClock} /> Patient history
              </button>
              <button type="button" className="station-bar-btn" onClick={onToggleAI}>
                <Ico as={Sparkles} /> Gini AI
              </button>
              {onPasteNotes && (
                <button
                  type="button"
                  className="station-bar-btn"
                  onClick={onPasteNotes}
                  title="Paste clinical notes to auto-fill"
                >
                  <Ico as={ClipboardPaste} /> Paste
                </button>
              )}
              <PrintMenu
                onPrintRx={onPrintRx}
                onPrintMedCard={onPrintMedCard}
                onPrintBoth={onPrintBoth}
              />
              {onEndVisit && (
                <button
                  type="button"
                  className="station-bar-btn station-bar-btn--primary"
                  onClick={onEndVisit}
                >
                  <Ico as={CircleCheck} /> End Visit
                </button>
              )}
            </>
          }
        />
      </div>
      <PatientCard
        patient={patient}
        appointment={appointment}
        latestVitals={latestVitals}
        visitStart={visitStart}
      />
    </>
  );
});

export default VisitTopbar;

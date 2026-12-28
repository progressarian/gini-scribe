import { Eye, NotebookPen, Printer } from "lucide-react";
import LoadingRows from "../giniflow/LoadingRows";
import Ico from "../giniflow/Ico";
import { useEffect, useState } from "react";
import useAuthStore from "../../stores/authStore";
import { CAPABILITIES, hasCapability } from "../../../shared/permissions.js";
import { useVisitNotes, fetchVisitNotePrescription } from "../../queries/hooks/useVisitNotes";
import PdfViewerModal from "../visit/PdfViewerModal";
import { fmtDate } from "../visit/helpers";
import usePrintBlob from "../../hooks/usePrintBlob";
import "./VisitNotesSection.css";
import { doctorLabel } from "../../../shared/labOnly.js";

const TITLE = "Visit notes";
const PAGE_SIZE = 5;

const SOURCE_LABEL = {
  scribe: "Written in Scribe",
};

const LOOKS = {
  visit: {
    section: "sc",
    head: "sch",
    title: "sct",
    body: "scb",
    button: "bx bx-p",
    quiet: "bx bx-n",
    preview: 600,
  },
  consult: {
    section: "csec",
    head: "cs-head",
    button: "btn-sm",
    quiet: "btn-sm",
    preview: 400,
  },
  mo: {
    section: "dp-sec",
    title: "dp-sec-title",
    button: "st-btn st-btn-g",
    quiet: "st-btn st-btn-g",
    preview: 250,
  },
};

const sectionsOf = (note) =>
  String(note || "")
    .split(/\n\s*---\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);

async function errorMessageOf(err) {
  const body = err?.response?.data;
  if (body instanceof Blob) {
    try {
      return JSON.parse(await body.text())?.error || "";
    } catch {
      return "";
    }
  }
  return body?.error || "";
}

function NoteCard({ note, look, canPrint, busy, onOpen, initiallyOpen }) {
  const [open, setOpen] = useState(initiallyOpen);
  const [expanded, setExpanded] = useState(false);
  const long = note.note.length > look.preview;
  const text = expanded || !long ? note.note : `${note.note.slice(0, look.preview).trimEnd()}…`;
  const day = fmtDate(note.visit_date);
  const titleId = `vnote-title-${note.id}`;
  const bodyId = `vnote-body-${note.id}`;
  const working = (action) => busy?.id === note.id && busy.action === action;

  return (
    <article className={`vnote${open ? "" : " vnote--closed"}`} aria-labelledby={titleId}>
      <header className="vnote-head">
        <h3 className="vnote-heading" id={titleId}>
          <button
            type="button"
            className="vnote-toggle"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => setOpen((v) => !v)}
          >
            <span className="vnote-chevron" aria-hidden="true">
              {open ? "▾" : "▸"}
            </span>
            <span className="vnote-date">{day || "Date not recorded"}</span>
            <span className="vnote-doctor">
              {doctorLabel(note.doctor_name) || "Doctor not recorded"}
            </span>
            {note.visit_type && <span className="vnote-type">{note.visit_type}</span>}
            {SOURCE_LABEL[note.source] && (
              <span className={`vnote-src vnote-src--${note.source}`}>
                {SOURCE_LABEL[note.source]}
              </span>
            )}
          </button>
        </h3>
        {canPrint && (
          <div className="vnote-acts">
            <button
              type="button"
              className={look.quiet}
              disabled={!!busy}
              aria-label={`View prescription for the visit of ${day}`}
              onClick={() => onOpen(note, "view")}
            >
              <Ico as={Eye} size={13} /> {working("view") ? "Opening…" : "View prescription"}
            </button>
            <button
              type="button"
              className={look.button}
              disabled={!!busy}
              aria-label={`Print prescription for the visit of ${day}`}
              onClick={() => onOpen(note, "print")}
            >
              <Ico as={Printer} size={13} />{" "}
              {working("print") ? "Preparing…" : "Print prescription"}
            </button>
          </div>
        )}
      </header>
      <div className="vnote-body" id={bodyId} hidden={!open}>
        {sectionsOf(text).map((section, i) => (
          <p key={i} className="vnote-section">
            {section}
          </p>
        ))}
      </div>
      {open && long && (
        <button
          type="button"
          className="vnote-more"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "Show less" : "Show full note"}
        </button>
      )}
    </article>
  );
}

export default function VisitNotesSection({
  patientId,
  patientName,
  variant = "visit",
  enabled = true,
  id = "s-visit-notes",
  onError,
}) {
  const me = useAuthStore((s) => s.currentDoctor);
  const canRead = hasCapability(me, CAPABILITIES.PATIENT_CHART);
  const canPrint =
    canRead &&
    (hasCapability(me, CAPABILITIES.GINIFLOW_PRINT_RX) ||
      hasCapability(me, CAPABILITIES.CLINICAL_WRITE));
  const query = useVisitNotes(patientId, enabled && canRead);
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [busy, setBusy] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [failure, setFailure] = useState("");
  const printBlob = usePrintBlob();
  const look = LOOKS[variant];
  const titleId = `${id}-title`;

  useEffect(
    () => () => {
      if (viewing) URL.revokeObjectURL(viewing.url);
    },
    [viewing],
  );

  if (!canRead) return null;

  const notes = query.data || [];
  const shown = notes.slice(0, visible);
  const remaining = notes.length - shown.length;

  const nameOf = (note) =>
    `Prescription — ${patientName || "patient"} — ${fmtDate(note.visit_date)}`;

  const open = async (note, action) => {
    setBusy({ id: note.id, action });
    setFailure("");
    try {
      const blob = await fetchVisitNotePrescription(patientId, note.id);
      if (action === "print") {
        printBlob(blob, nameOf(note));
        return;
      }
      setViewing({
        url: URL.createObjectURL(blob),
        mimeType: "application/pdf",
        fileName: nameOf(note),
        title: nameOf(note),
        docDate: note.visit_date,
        source: SOURCE_LABEL[note.source],
      });
    } catch (err) {
      const message =
        (await errorMessageOf(err)) || "The prescription could not be prepared. Please try again.";
      setFailure(message);
      onError?.(message);
    } finally {
      setBusy(null);
    }
  };

  const title = (
    <h2 className={look.head === "cs-head" ? "sec-title" : look.title} id={titleId}>
      {look.title === "sct" && (
        <span className="sci ic-b" aria-hidden="true">
          <Ico as={NotebookPen} size={15} />
        </span>
      )}
      {look.title !== "sct" && (
        <span className="sec-title__icon">
          <Ico as={NotebookPen} size={15} />
        </span>
      )}
      {look.title === "sct" ? "Visit notes" : TITLE}
      {notes.length > 0 && <span className="vnote-count">{notes.length}</span>}
    </h2>
  );

  const body = (
    <>
      {query.isLoading && <LoadingRows label="Loading notes…" type="list" rows={3} />}
      {query.isError && (
        <div className="vnote-state" role="alert">
          <p>
            {query.error?.response?.data?.error || "Unable to load the notes for this patient."}
          </p>
          <button type="button" className={look.quiet} onClick={() => query.refetch()}>
            Try again
          </button>
        </div>
      )}
      {query.isSuccess && notes.length === 0 && (
        <div className="vnote-state">
          <p className="vnote-empty-title">No visit notes yet</p>
          <p>
            Notes appear here once a visit note is written in Scribe or imported from HealthRay.
          </p>
        </div>
      )}
      {failure && (
        <p className="vnote-failure" role="alert">
          {failure}
        </p>
      )}
      {shown.map((note, index) => (
        <NoteCard
          key={note.id}
          note={note}
          initiallyOpen={index === 0}
          look={look}
          canPrint={canPrint}
          busy={busy}
          onOpen={open}
        />
      ))}
      {remaining > 0 && (
        <button
          type="button"
          className={`${look.quiet} vnote-load`}
          onClick={() => setVisible((v) => v + PAGE_SIZE)}
        >
          Load {Math.min(PAGE_SIZE, remaining)} more {remaining === 1 ? "note" : "notes"} (
          {remaining} older)
        </button>
      )}
      {viewing && (
        <PdfViewerModal printable={canPrint} src={viewing} onClose={() => setViewing(null)} />
      )}
    </>
  );

  return (
    <section className={`${look.section} vnotes`} id={id} aria-labelledby={titleId}>
      {look.head ? <div className={look.head}>{title}</div> : title}
      {look.body ? <div className={look.body}>{body}</div> : body}
    </section>
  );
}

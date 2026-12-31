import { errorText } from "../../lib/errorText";
import { useEffect, useId, useRef, useState } from "react";
import { Ban, SearchX, TriangleAlert } from "lucide-react";
import ConfirmModal from "../ui/ConfirmModal";
import Pagination, { DEFAULT_PAGE_SIZES } from "../ui/Pagination";
import SearchBox from "../ui/SearchBox";
import Ico from "../giniflow/Ico";
import LoadingRows from "../giniflow/LoadingRows";
import StationBar from "../giniflow/StationBar";
import { PatientRow } from "../giniflow/lab/LabCards";
import { LabEmpty } from "../giniflow/lab/LabSection";
import { countOf } from "../giniflow/lab/labDisplay";
import {
  useBlockedPatients,
  usePatientBlockHistory,
  useUnblockPatient,
} from "../../queries/hooks/usePatientBlocks";
import { BLOCK_ACTIONS } from "../../../shared/patientBlockReasons";
import { fmtDate } from "../../utils/helpers";
import "../../styles/giniflow-station.css";
import "../giniflow/lab/labRoom.css";
import "./BlockedPatientsView.css";
import TextArea from "../ui/TextArea.jsx";

const SEARCH_DELAY_MS = 300;
const TOAST_MS = 4000;

const ACTION_LABELS = {
  [BLOCK_ACTIONS.BLOCK]: "Blocked",
  [BLOCK_ACTIONS.UNBLOCK]: "Unblocked",
  [BLOCK_ACTIONS.OVERRIDE_BOOKING]: "Booked while blocked",
  [BLOCK_ACTIONS.OVERRIDE_WRITE]: "Changed while blocked",
  [BLOCK_ACTIONS.SYNCED_WHILE_BLOCKED]: "Synced while blocked",
};

const dateText = (value) => (value ? fmtDate(value) : "—");
const joined = (parts) => parts.filter(Boolean).join(" · ");

export default function BlockedPatientsView() {
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZES[1]);
  const [expanded, setExpanded] = useState(null);
  const [unblocking, setUnblocking] = useState(null);
  const [toast, setToast] = useState("");
  const toastTimer = useRef(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(search.trim());
      setPage(1);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const { data, isPending, isError, error, isFetching, refetch } = useBlockedPatients({
    q: term || undefined,
    page,
    limit: pageSize,
  });
  const rows = data?.data ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  useEffect(() => {
    if (data && page > totalPages) setPage(totalPages);
  }, [data, page, totalPages]);

  const showToast = (text) => {
    clearTimeout(toastTimer.current);
    setToast(text);
    toastTimer.current = setTimeout(() => setToast(""), TOAST_MS);
  };

  return (
    <div className="gf lab-room blocked-page">
      <StationBar
        icon={<Ico as={Ban} size={16} />}
        title="Blocked patients"
        sub="Cannot book, get messages or sign in to the patient app"
        failed={isError}
        showStations={false}
        tools={
          <SearchBox
            value={search}
            onChange={setSearch}
            label="Search blocked patients"
            placeholder="Name, file no or phone…"
            alwaysOpen
          />
        }
      />
      <div className="scroll">
        <div className="inner">
          <div className="lab-queue">
            {isPending ? (
              <div className="lab-stage">
                <LoadingRows label="Loading blocked patients" rows={6} />
              </div>
            ) : isError && !data ? (
              <LabEmpty
                icon={TriangleAlert}
                title="Unable to load blocked patients"
                action={{ label: "Try again", onClick: () => refetch() }}
              >
                {errorText(error)}
              </LabEmpty>
            ) : total === 0 ? (
              <LabEmpty
                icon={term ? SearchX : Ban}
                title={term ? "No blocked patients match that search" : "No patients are blocked"}
                action={term ? { label: "Clear search", onClick: () => setSearch("") } : undefined}
              >
                {term
                  ? "Try a different name, file number or phone."
                  : "Patients an administrator blocks are listed here."}
              </LabEmpty>
            ) : (
              <>
                <div className="lab-stage">
                  <ul className="pt-list">
                    {rows.map((row) => (
                      <BlockedRow
                        key={row.id}
                        row={row}
                        expanded={expanded === row.id}
                        onToggle={() => setExpanded(expanded === row.id ? null : row.id)}
                        onUnblock={() => setUnblocking(row)}
                      />
                    ))}
                  </ul>
                </div>
                <Pagination
                  page={page}
                  pageSize={pageSize}
                  total={total}
                  onChange={setPage}
                  onPageSizeChange={setPageSize}
                  disabled={isFetching}
                  unit="blocked patients"
                />
              </>
            )}
          </div>
        </div>
      </div>

      {unblocking && (
        <UnblockModal
          patient={unblocking}
          onClose={() => setUnblocking(null)}
          onDone={(name) => showToast(`${name} is no longer blocked`)}
        />
      )}
      {toast && (
        <div className="toast show" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

function BlockedRow({ row, expanded, onToggle, onUnblock }) {
  const historyId = useId();
  const altPhones = Array.isArray(row.alt_phone) ? row.alt_phone.filter(Boolean) : [];
  return (
    <PatientRow
      row={{
        patientId: row.id,
        name: row.name || "Name not recorded",
        fileNo: row.file_no,
        age: row.age,
        sex: row.sex,
      }}
      tags={
        <span className="badge blocked-reason">{row.blocked_label || "Reason not recorded"}</span>
      }
      meta={[row.phone, altPhones.length > 0 && `alt ${altPhones.join(", ")}`, row.email]}
      side={
        <>
          <button
            type="button"
            className="st-btn st-btn-g"
            aria-expanded={expanded}
            aria-controls={expanded ? historyId : undefined}
            aria-label={`${expanded ? "Hide history" : "History"} of ${row.name}`}
            onClick={onToggle}
          >
            {expanded ? "Hide history" : "History"}
          </button>
          <button
            type="button"
            className="st-btn blocked-unblock"
            aria-label={`Unblock ${row.name}`}
            onClick={onUnblock}
          >
            Unblock
          </button>
        </>
      }
    >
      {row.blocked_note && <p className="blocked-note">{row.blocked_note}</p>}
      <p className="blocked-facts">
        {joined([
          `Blocked by ${row.blocked_by || "—"} on ${dateText(row.blocked_at)}`,
          row.last_visit_date
            ? `Last visit ${dateText(row.last_visit_date)} (${countOf(row.visit_count, "visit")})`
            : "No visits recorded",
          row.address,
        ])}
      </p>
      {expanded && <BlockHistory id={historyId} patientId={row.id} />}
    </PatientRow>
  );
}

function BlockHistory({ id, patientId }) {
  const { data: history = [], isPending, isError, refetch } = usePatientBlockHistory(patientId);
  return (
    <section className="blocked-history" id={id} aria-labelledby={`${id}-title`}>
      <h3 className="blocked-history__title" id={`${id}-title`}>
        Block history
      </h3>
      {isPending ? (
        <LoadingRows label="Loading history…" type="lines" rows={3} />
      ) : isError ? (
        <p role="alert">
          Unable to load the history.{" "}
          <button type="button" className="st-btn st-btn-g" onClick={() => refetch()}>
            Try again
          </button>
        </p>
      ) : history.length === 0 ? (
        <p>No history recorded.</p>
      ) : (
        <ul>
          {history.map((entry) => (
            <li key={entry.id}>
              <strong>{ACTION_LABELS[entry.action] || entry.action}</strong>
              {" · "}
              {joined([
                entry.label,
                entry.note,
                entry.actor_name || "System",
                dateText(entry.created_at),
              ])}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function UnblockModal({ patient, onClose, onDone }) {
  const noteId = useId();
  const [note, setNote] = useState("");
  const unblock = useUnblockPatient();
  const reason = note.trim();

  const submit = async () => {
    if (!reason || unblock.isPending) return;
    try {
      await unblock.mutateAsync({ patientId: patient.id, note: reason });
    } catch {
      return;
    }
    onDone(patient.name);
    onClose();
  };

  return (
    <ConfirmModal
      open
      variant="purple"
      title={`Unblock ${patient.name}?`}
      confirmLabel={unblock.isPending ? "Unblocking…" : "Unblock"}
      confirmDisabled={!reason}
      busy={unblock.isPending}
      error={
        unblock.isError
          ? unblock.error?.response?.data?.error || "Could not unblock this patient."
          : null
      }
      onConfirm={submit}
      onCancel={unblock.isPending ? undefined : onClose}
      message={
        <>
          <div className="blocked__who">{joined([patient.file_no, patient.phone])}</div>
          <div className="blocked__who">
            They will be able to book appointments, receive messages and sign in to the patient app
            again.
          </div>
          <label htmlFor={noteId} className="blocked__label">
            Why is this block being lifted? (required)
          </label>
          <TextArea
            id={noteId}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            className="blocked__textarea"
            autoFocus
          />
        </>
      }
    />
  );
}

import { errorText } from "../../../lib/errorText";
import { useState } from "react";
import {
  useAdvanceSample,
  useMarkCaseSentOutside,
  useMarkOrderSentOutside,
  useOutsidePending,
  useRemoveOutsideEntry,
} from "../../../queries/hooks/useGiniflowLab";
import {
  ArrowLeftRight,
  FileText,
  Files,
  Layers,
  Mail,
  SearchX,
  Send,
  TestTube,
  Trash2,
  TriangleAlert,
  Upload,
} from "lucide-react";
import Ico from "../Ico";
import LoadingRows from "../LoadingRows";
import ConfirmModal from "../../ui/ConfirmModal";
import Pagination from "../../ui/Pagination";
import SearchBox from "../../ui/SearchBox";
import DatePicker from "../../DatePicker";
import DialogPatient from "./DialogPatient";
import "./labDialogs.css";
import LabSection, { LabEmpty } from "./LabSection";
import { FilterTiles } from "./LabStageTiles";
import { PatientRow, RefundedNotice, SampleNumber, Tests, WaitLine } from "./LabCards";
import { countOf, refByText } from "./labDisplay";
import { TEST_PILL } from "../../../../shared/labTestStates.js";
import TextArea from "../../ui/TextArea.jsx";
import { formatDateTime, formatDate } from "../../../../shared/dateFormat.js";

const STATUS_TEXT = {
  collected: "Collected — not sent",
  sent: "Sent to outside lab",
  uploaded: "Report uploaded",
};

const TEST_STATE = {
  collected: TEST_PILL.idle,
  sent: TEST_PILL.outside,
  uploaded: TEST_PILL.in,
};

const STATUS_TILES = [
  { key: "all", label: "All", sub: "every status", icon: Layers, tone: "all" },
  {
    key: "collected",
    label: "Collected",
    sub: "not sent yet",
    icon: TestTube,
    tone: "collected",
  },
  { key: "sent", label: "Sent", sub: "waiting for report", icon: Send, tone: "results" },
  { key: "uploaded", label: "Uploaded", sub: "today", icon: FileText, tone: "reported" },
];

const SECTIONS = {
  all: { title: "Outside lab samples", icon: Mail, tone: "all" },
  collected: { title: "Collected — send to the outside lab", icon: TestTube, tone: "collected" },
  sent: { title: "Sent — waiting for the report", icon: Send, tone: "results" },
  uploaded: { title: "Reports uploaded today", icon: FileText, tone: "reported" },
};

const STATUS_PILL = { collected: "sp-sample", sent: "sp-process", uploaded: "sp-ready" };

const when = (iso) => formatDateTime(iso) || "—";

const day = (iso) => formatDate(iso);

const waitingText = (days) => (days <= 0 ? "Today" : countOf(days, "day"));

const NO_FILTERS = { q: "", status: "all", from: "", to: "" };

const DATE_STYLE = {
  height: 32,
  padding: "0 32px 0 34px",
  borderRadius: "var(--r)",
  border: "1px solid var(--bd)",
  fontSize: 13,
  color: "var(--ink)",
};

const labTarget = (row) => ({
  kind: row.kind,
  ref: row.kind === "case" ? row.caseNo : row.orderId,
  patient: row.patient,
  visitDate: row.visitDate,
  tests: row.testList,
});

const doneAt = (verb, at, by) => `${verb} ${when(at)}${by ? ` by ${by}` : ""}`;

const statusNote = (row) =>
  row.status === "uploaded"
    ? doneAt("Uploaded", row.uploadedAt, row.uploadedBy)
    : row.status === "sent"
      ? doneAt("Sent", row.sentAt, row.sentBy)
      : doneAt("Collected", row.collectedAt);

const waitLabel = (row) => {
  if (row.status === "uploaded") return "report on the chart";
  return row.daysWaiting <= 0 ? "visit" : "since the visit";
};

function PendingRow({ row, busy, canSend, canRemove, onReports, onSwitchLab, onSend, onRemove }) {
  const uploaded = row.status === "uploaded";
  return (
    <PatientRow
      row={{ ...row.patient, patientId: row.patient.id }}
      tags={<SampleNumber row={row} />}
      meta={[refByText(row), `Visit ${day(row.visitDate)}`, statusNote(row)]}
      side={
        <>
          <span className={`sp ${STATUS_PILL[row.status]}`}>{STATUS_TEXT[row.status]}</span>
          <WaitLine
            value={uploaded ? "Done" : waitingText(row.daysWaiting)}
            label={waitLabel(row)}
          />
          <div className="lab-pt__acts">
            {canRemove && !row.partial && (
              <button
                type="button"
                className="st-btn st-btn-g"
                disabled={busy}
                aria-label={`Delete outside entry for ${row.patient.name}`}
                onClick={() => onRemove(row)}
              >
                <Ico as={Trash2} /> Delete
              </button>
            )}
            {onSwitchLab && (
              <button
                type="button"
                className="st-btn st-btn-g"
                disabled={busy}
                onClick={() => onSwitchLab(labTarget(row))}
              >
                <Ico as={ArrowLeftRight} /> Change lab
              </button>
            )}
            {canSend && row.status === "collected" && (
              <button
                type="button"
                className="st-btn st-btn-g"
                disabled={busy}
                onClick={() => onSend(row)}
              >
                <Ico as={Send} /> Mark sent
              </button>
            )}
            <button
              type="button"
              className={`st-btn ${row.reports ? "st-btn-g" : "st-btn-tl"}`}
              disabled={busy}
              onClick={() => onReports(labTarget(row))}
            >
              {row.reports ? (
                <>
                  <Ico as={Files} /> Reports ({row.reports})
                </>
              ) : (
                <>
                  <Ico as={Upload} /> Upload report
                </>
              )}
            </button>
          </div>
        </>
      }
    >
      <Tests tests={row.tests.map((name) => ({ name, state: TEST_STATE[row.status] }))} />
      <RefundedNotice refunded={row.refunded} ask={row.status !== "uploaded"} />
    </PatientRow>
  );
}

export default function OutsidePendingPanel({
  onToast,
  onReports,
  onSwitchLab = null,
  canSend = true,
  canRemove = false,
}) {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [sending, setSending] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [removeReason, setRemoveReason] = useState("");
  const [page, setPage] = useState(1);
  const { data, isLoading, isPlaceholderData, isError, error, refetch } = useOutsidePending({
    ...filters,
    page,
  });
  const advance = useAdvanceSample();
  const sendCase = useMarkCaseSentOutside();
  const sendTests = useMarkOrderSentOutside();
  const remove = useRemoveOutsideEntry();
  const sendBusy = advance.isPending || sendCase.isPending || sendTests.isPending;
  const busy = sendBusy || remove.isPending;
  const filtered =
    filters.q.trim().length >= 2 || filters.status !== "all" || filters.from || filters.to;
  const rows = data?.rows ?? [];
  const pickFilter = (key) => (value) => {
    setFilters((was) => ({ ...was, [key]: value }));
    setPage(1);
  };
  const clearFilters = () => {
    setFilters(NO_FILTERS);
    setPage(1);
  };
  const waiting = isLoading || isPlaceholderData;
  const section = SECTIONS[filters.status];

  const onRemove = (row) => {
    remove.reset();
    setRemoveReason("");
    setRemoving(row);
  };

  const closeRemove = () => {
    if (remove.isPending) return;
    setRemoving(null);
  };

  const confirmRemove = () =>
    remove.mutate(
      {
        kind: removing.kind,
        ref: removing.kind === "case" ? removing.caseNo : removing.orderId,
        reason: removeReason.trim(),
      },
      {
        onSuccess: () => {
          onToast(`${removing.patient.name}'s outside entry deleted`);
          setRemoving(null);
        },
      },
    );

  const confirmSend = () => {
    const row = sending;
    const done = {
      onSuccess: () => {
        onToast(`${row.patient.name}'s sample marked sent to the outside lab`);
        setSending(null);
      },
      onError: (e) => {
        onToast(e?.response?.data?.error || "Could not mark the sample sent");
        setSending(null);
      },
    };
    if (row.kind === "case") return sendCase.mutate({ caseNo: row.caseNo }, done);
    if (row.partial) return sendTests.mutate({ orderId: row.orderId }, done);
    return advance.mutate({ orderId: row.orderId, to: "sent_outside" }, done);
  };

  return (
    <section className="lab-queue" aria-label="Outside reports pending">
      <FilterTiles
        label="Filter outside reports by status"
        ready={Boolean(data)}
        loading={isLoading}
        tiles={STATUS_TILES.map((tile) => ({ ...tile, count: data?.counts?.[tile.key] ?? 0 }))}
        value={filters.status}
        onChange={pickFilter("status")}
      />

      <div className="lab-toolbar">
        <SearchBox
          value={filters.q}
          onChange={pickFilter("q")}
          label="Search outside reports"
          placeholder="Search by patient name, UHID or test"
          alwaysOpen
        />
        <div className="op-date">
          <span aria-hidden="true">From</span>
          <DatePicker
            ariaLabel="From"
            value={filters.from}
            maxDate={filters.to || undefined}
            onChange={pickFilter("from")}
            style={DATE_STYLE}
          />
        </div>
        <div className="op-date">
          <span aria-hidden="true">To</span>
          <DatePicker
            ariaLabel="To"
            value={filters.to}
            minDate={filters.from || undefined}
            onChange={pickFilter("to")}
            style={DATE_STYLE}
          />
        </div>
        {filtered && (
          <button type="button" className="sq-clearfilter" onClick={clearFilters}>
            Clear filters
          </button>
        )}
      </div>

      {waiting ? (
        <div className="lab-stage">
          <LoadingRows label="Loading outside reports" rows={6} />
        </div>
      ) : isError && !data ? (
        <LabEmpty
          icon={TriangleAlert}
          title="Unable to load the outside reports"
          action={{ label: "Try again", onClick: () => refetch() }}
        >
          {errorText(error)}
        </LabEmpty>
      ) : !rows.length ? (
        filtered ? (
          <LabEmpty icon={SearchX} title="No outside reports match these filters." />
        ) : (
          <LabEmpty icon={Mail} title="No outside reports pending">
            A test appears here once its sample is collected and stays until its report is uploaded.
          </LabEmpty>
        )
      ) : (
        <>
          <LabSection
            icon={section.icon}
            tone={section.tone}
            title={section.title}
            count={data.total}
          >
            <ul className="pt-list">
              {rows.map((row) => (
                <PendingRow
                  key={row.key}
                  canSend={canSend}
                  canRemove={canRemove}
                  onRemove={onRemove}
                  onReports={onReports}
                  onSwitchLab={onSwitchLab}
                  row={row}
                  busy={busy}
                  onSend={setSending}
                />
              ))}
            </ul>
          </LabSection>
          {data.pages > 1 && (
            <Pagination
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              onChange={setPage}
              unit="reports"
            />
          )}
        </>
      )}
      <ConfirmModal
        open={!!sending}
        icon={Send}
        title="Mark this sample as sent?"
        message={
          sending ? (
            <div className="gf gf-layer lab-dlg">
              <DialogPatient patient={sending.patient} visitDate={sending.visitDate} />
              <p className="lab-dlg__line">
                <strong>Tests:</strong> {sending.tests.join(", ") || "—"}
              </p>
              <div className="lab-dlg__warn" role="note">
                <Ico as={TriangleAlert} />
                <ul>
                  <li>Confirm only after the sample has left for the outside lab.</li>
                  <li>Your name and the time are recorded.</li>
                </ul>
              </div>
            </div>
          ) : null
        }
        confirmLabel={sendBusy ? "Saving…" : "Mark sent"}
        variant="brand"
        busy={sendBusy}
        onConfirm={confirmSend}
        onCancel={() => {
          if (!sendBusy) setSending(null);
        }}
      />
      <ConfirmModal
        open={!!removing}
        title={removing ? `Delete the outside entry for ${removing.patient.name}?` : ""}
        message={
          removing ? (
            <>
              <p>
                {removing.patient.name}
                {removing.patient.fileNo ? ` (${removing.patient.fileNo})` : ""} ·{" "}
                {day(removing.visitDate)} · {STATUS_TEXT[removing.status]}
                <br />
                Tests: {removing.tests.join(", ") || "—"}
              </p>
              <p>
                The entry is removed from this list and from the lab queue, and cannot be restored
                from the screen. The deletion is recorded with your name and reason.
              </p>
              <label className="op-date" htmlFor="outside-remove-reason">
                Reason (required)
              </label>
              <TextArea
                id="outside-remove-reason"
                className="op-input"
                rows={3}
                maxLength={300}
                value={removeReason}
                onChange={(e) => setRemoveReason(e.target.value)}
                aria-invalid={!!remove.error}
                aria-describedby={remove.error ? "outside-remove-error" : undefined}
                style={{ width: "100%" }}
              />
            </>
          ) : null
        }
        confirmLabel={remove.isPending ? "Deleting…" : "Delete entry"}
        confirmDisabled={removeReason.trim().length < 3}
        busy={remove.isPending}
        error={
          remove.error
            ? remove.error?.response?.data?.error || "Could not delete the entry — try again"
            : null
        }
        onConfirm={confirmRemove}
        onCancel={closeRemove}
      />
    </section>
  );
}

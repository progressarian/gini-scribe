import { useRef, useState } from "react";
import { Ban, Layers, TriangleAlert, Undo2 } from "lucide-react";
import ConfirmModal from "../ui/ConfirmModal";
import LoadingRows from "./LoadingRows";
import LabSection, { LabEmpty } from "./lab/LabSection";
import { FilterTiles } from "./lab/LabStageTiles";
import { PatientRow } from "./lab/LabCards";
import { countOf, shortDate } from "./lab/labDisplay";
import { useCancelledTests, useRestoreTest } from "../../queries/hooks/useGiniflowCancelled";
import "./cancelledTests.css";

const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;

const when = (iso) =>
  iso
    ? new Date(iso).toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
      })
    : "";

const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

const paidText = (row) =>
  row.amountPaid > 0 ? `${rupees(row.amountPaid)} paid` : `${rupees(row.price)} · Not paid`;

const patientMeta = ({ patient, visitDate }) =>
  [
    patient.age && patient.sex ? `${patient.age}${patient.sex[0]}` : patient.age,
    visitDate === todayIso() ? "Today" : visitDate,
  ]
    .filter(Boolean)
    .join(" · ");

const cancelledBy = (row) => row.cancelledBy || (row.source === "healthray" ? "HealthRay" : null);

const groupKey = (row) =>
  JSON.stringify([
    row.patient.id,
    row.visitDate,
    when(row.cancelledAt),
    cancelledBy(row),
    row.reasonLabel,
    row.note,
  ]);

const groupCancels = (rows) => [
  ...rows
    .reduce((groups, row) => {
      const key = groupKey(row);
      return groups.set(key, [...(groups.get(key) || []), row]);
    }, new Map())
    .entries(),
];

function RestoreBody({ row }) {
  return (
    <dl className="cx-confirm">
      <div>
        <dt>Patient</dt>
        <dd>
          {row.patient.name} · {row.patient.fileNo}
        </dd>
      </div>
      <div>
        <dt>Test</dt>
        <dd>
          {row.tests} · {row.visitDate}
        </dd>
      </div>
      <div>
        <dt>Payment</dt>
        <dd>
          {row.amountPaid > 0
            ? `${rupees(row.amountPaid)} already paid — it comes back as paid, nothing is collected again`
            : `Not paid — ${rupees(row.price)} goes back on the patient's bill`}
        </dd>
      </div>
      <div>
        <dt>Afterwards</dt>
        <dd>
          {row.visitDate === todayIso()
            ? "The test is back in this station's queue."
            : "The report can be uploaded from this list."}
        </dd>
      </div>
    </dl>
  );
}

function UploadReport({ row, onUpload, busy }) {
  const input = useRef(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="application/pdf,image/*,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        hidden
        aria-label={`Report file for ${row.patient.name}`}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onUpload(row, file);
        }}
      />
      <button
        type="button"
        className="st-btn st-btn-grn"
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        Upload report
      </button>
    </>
  );
}

function TestAction({ row, canRestore, busy, onAsk, onUpload }) {
  if (row.restoredAt) {
    if (!row.reported && row.visitDate !== todayIso() && onUpload)
      return <UploadReport row={row} onUpload={onUpload} busy={busy} />;
    return null;
  }
  if (!canRestore || !row.canRestore) return null;
  return (
    <button
      type="button"
      className="st-btn st-btn-g"
      aria-label={`Restore ${row.tests} for ${row.patient.name}`}
      disabled={busy}
      onClick={() => onAsk(row)}
    >
      Restore
    </button>
  );
}

const restoredText = (row) =>
  [
    `Restored ${when(row.restoredAt)}${row.restoredBy ? ` by ${row.restoredBy}` : ""}`,
    row.reported ? "Report uploaded" : row.visitDate === todayIso() ? "Back in the queue" : null,
  ]
    .filter(Boolean)
    .join(" · ");

function CancelledTest({ row, ...action }) {
  return (
    <li className={`cx-test${row.restoredAt ? " is-restored" : ""}`}>
      <div className="cx-test__body">
        <span className="cx-test__name">{row.tests}</span>
        <span className="cx-test__price">{paidText(row)}</span>
        {row.restoredAt && <span className="cx-test__restored">{restoredText(row)}</span>}
        {!row.restoredAt && row.whyNot && <span className="cx-test__note">{row.whyNot}</span>}
      </div>
      <TestAction row={row} {...action} />
    </li>
  );
}

const reasonText = ({ reasonLabel, note }) => [reasonLabel, note].filter(Boolean).join(" — ");

const cancelledText = (row) => {
  const by = cancelledBy(row);
  return `${when(row.cancelledAt)}${by ? ` by ${by}` : ""}`;
};

function GroupTests({ rows, ...action }) {
  return (
    <ul className="cx-tests" aria-label={`Cancelled tests of ${rows[0].patient.name}`}>
      {rows.map((row) => (
        <CancelledTest key={row.orderId} row={row} {...action} />
      ))}
    </ul>
  );
}

function CancelGroup({ rows, ...action }) {
  const [first] = rows;
  return (
    <li className="cx-group">
      <div className="cx-group__head">
        <div className="cx-group__who">
          <span className="cx-group__name">{first.patient.name}</span>
          {first.patient.fileNo && <span className="badge b-ink">{first.patient.fileNo}</span>}
          <span className="cx-group__meta">{patientMeta(first)}</span>
        </div>
        <div className="cx-group__why">
          <span className="cx-group__reason">{reasonText(first)}</span>
          <span className="cx-group__meta">{cancelledText(first)}</span>
        </div>
      </div>
      <GroupTests rows={rows} {...action} />
    </li>
  );
}

function CancelRow({ rows, ...action }) {
  const [first] = rows;
  const restored = rows.every((row) => row.restoredAt);
  return (
    <PatientRow
      row={{ ...first.patient, patientId: first.patient.id }}
      meta={[
        first.visitDate === todayIso() ? "Visit today" : `Visit ${shortDate(first.visitDate)}`,
        `Cancelled ${cancelledText(first)}`,
      ]}
      side={
        <span className={`sp ${restored ? "sp-done" : "sp-pay"}`}>
          {restored ? "Restored" : "Cancelled"}
        </span>
      }
    >
      <div className="lab-pt__reason">{reasonText(first)}</div>
      <GroupTests rows={rows} {...action} />
    </PatientRow>
  );
}

const VIEWS = {
  all: { title: "Cancelled in the last 3 days", icon: Ban, tone: "cancelled", holds: () => true },
  cancelled: {
    title: "Cancelled — not restored",
    icon: Ban,
    tone: "cancelled",
    holds: (row) => !row.restoredAt,
  },
  restored: {
    title: "Restored",
    icon: Undo2,
    tone: "reported",
    holds: (row) => Boolean(row.restoredAt),
  },
};

const TILES = [
  { key: "all", label: "All tests", sub: "last 3 days", icon: Layers, tone: "all" },
  { key: "cancelled", label: "Cancelled", sub: "not restored", icon: Ban, tone: "cancelled" },
  { key: "restored", label: "Restored", sub: "after cancelling", icon: Undo2, tone: "reported" },
];

function CancelledTab({ rows, ready, loading, failed, onRetry, ...action }) {
  const [view, setView] = useState("all");
  const shown = rows.filter(VIEWS[view].holds);
  const patients = new Set(shown.map((row) => row.patient.id)).size;
  return (
    <>
      <FilterTiles
        label="Filter cancelled tests"
        ready={ready}
        loading={loading}
        tiles={TILES.map((tile) => ({ ...tile, count: rows.filter(VIEWS[tile.key].holds).length }))}
        value={view}
        onChange={setView}
      />
      {loading ? (
        <div className="lab-stage">
          <LoadingRows label="Loading cancelled tests" rows={6} />
        </div>
      ) : failed ? (
        <LabEmpty
          icon={TriangleAlert}
          title="Unable to load cancelled tests"
          action={{ label: "Try again", onClick: onRetry }}
        >
          Please try again. If the problem continues, contact an administrator.
        </LabEmpty>
      ) : !shown.length ? (
        <LabEmpty
          icon={VIEWS[view].icon}
          title={
            rows.length
              ? "No tests with this status"
              : "No tests were cancelled here in the last 3 days."
          }
          action={rows.length ? { label: "Show all", onClick: () => setView("all") } : null}
        />
      ) : (
        <LabSection
          icon={VIEWS[view].icon}
          tone={VIEWS[view].tone}
          title={VIEWS[view].title}
          count={shown.length}
          detail={countOf(patients, "patient")}
        >
          <ul className="pt-list">
            {groupCancels(shown).map(([key, group]) => (
              <CancelRow key={key} rows={group} {...action} />
            ))}
          </ul>
        </LabSection>
      )}
    </>
  );
}

export default function CancelledTestsPanel({
  station,
  canRestore,
  onToast,
  onUpload,
  uploading,
  inTab = false,
}) {
  const { data, isLoading, isError, refetch } = useCancelledTests(station);
  const rows = data ?? [];
  const restore = useRestoreTest(station);
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(null);
  const [error, setError] = useState(null);
  const waiting = rows.filter((r) => !r.restoredAt);
  const patients = new Set(waiting.map((r) => r.patient.id)).size;
  const panelId = `${station}-cancelled`;

  const action = {
    canRestore,
    busy: restore.isPending || uploading,
    onAsk: (row) => {
      setError(null);
      setAsking(row);
    },
    onUpload,
  };

  const confirm = () =>
    restore.mutate(
      { orderId: asking.orderId },
      {
        onSuccess: () => {
          onToast?.(`${asking.tests} restored for ${asking.patient.name}`);
          setAsking(null);
          setError(null);
        },
        onError: (e) =>
          setError(e?.response?.data?.error || "Could not restore — nothing was changed"),
      },
    );

  return (
    <section className={inTab ? "lab-queue" : "cx-panel"} aria-label="Cancelled tests">
      {inTab ? (
        <CancelledTab
          rows={rows}
          ready={Boolean(data)}
          loading={isLoading}
          failed={isError && !data}
          onRetry={refetch}
          {...action}
        />
      ) : (
        <>
          <div className="grp-lbl grp-lbl-sp">
            <button
              type="button"
              className="sq-toggle"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpen((v) => !v)}
            >
              <span className={`sq-chev${open ? " open" : ""}`} aria-hidden="true">
                ▸
              </span>
              Cancelled — last 3 days
            </button>
            {waiting.length > 0 && (
              <span className="cx-count">
                {countOf(patients, "patient")} · {countOf(waiting.length, "test")}
              </span>
            )}
          </div>
          <div id={panelId} hidden={!open}>
            {isLoading ? (
              <LoadingRows label="Loading cancelled tests" />
            ) : isError ? (
              <div className="empty-note">
                Could not load cancelled tests.{" "}
                <button type="button" className="st-btn st-btn-g" onClick={() => refetch()}>
                  Try again
                </button>
              </div>
            ) : !rows.length ? (
              <div className="empty-note">No tests were cancelled here in the last 3 days.</div>
            ) : (
              <ul className="cx-list">
                {groupCancels(rows).map(([key, group]) => (
                  <CancelGroup key={key} rows={group} {...action} />
                ))}
              </ul>
            )}
          </div>
        </>
      )}
      <ConfirmModal
        open={!!asking}
        title={asking ? `Restore ${asking.tests} for ${asking.patient.name}?` : ""}
        message={asking ? <RestoreBody row={asking} /> : null}
        confirmLabel={restore.isPending ? "Restoring…" : "Restore test"}
        variant={inTab ? "brand" : "primary"}
        busy={restore.isPending}
        error={error}
        onConfirm={confirm}
        onCancel={() => {
          if (!restore.isPending) setAsking(null);
        }}
      />
    </section>
  );
}

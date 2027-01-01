import { useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Check,
  FileText,
  GripVertical,
  ListRestart,
  Monitor,
  MonitorUp,
  Stethoscope,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import Ico from "../../components/giniflow/Ico";
import LoadingRows from "../../components/giniflow/LoadingRows";
import StationBar from "../../components/giniflow/StationBar";
import TokenChip from "../../components/giniflow/TokenChip";
import { LabEmpty } from "../../components/giniflow/lab/LabSection";
import {
  usePlaceInQueue,
  useQueueLive,
  useQueueManager,
  useResetQueueOrder,
  useSetQueueStage,
} from "../../queries/hooks/useQueueScreen";
import { errorOf } from "../../components/billing/format";
import { toast } from "../../stores/uiStore";
import { istClock } from "../../../shared/homeCollection.js";
import { doctorLabel } from "../../../shared/labOnly.js";
import { QUEUE_STAGE_LABEL } from "../../../shared/chiefQueue.js";
import "../../styles/giniflow-station.css";
import "../../components/giniflow/lab/labRoom.css";
import "./QueueManagePage.css";

const COLUMNS = [
  { stage: "waiting", list: "waiting", empty: "No patients are waiting." },
  { stage: "with_doctor", list: "withDoctor", empty: "Drag the patient who is with the doctor." },
  { stage: "rx_explain", list: "rxExplain", empty: "No patient is at prescription explain." },
];

const STAGE_ACTIONS = {
  waiting: [
    { stage: "with_doctor", label: "With doctor", icon: Stethoscope, primary: true },
    { stage: "done", label: "Done", icon: Check },
  ],
  with_doctor: [
    { stage: "rx_explain", label: "Prescription explain", icon: FileText, primary: true },
    { stage: "waiting", label: "Back to waiting", icon: Undo2 },
    { stage: "done", label: "Done", icon: Check },
  ],
  rx_explain: [
    { stage: "done", label: "Done", icon: Check, primary: true },
    { stage: "with_doctor", label: "Back to doctor", icon: Undo2 },
  ],
  done: [{ stage: "waiting", label: "Bring back to waiting", icon: Undo2 }],
};

function PlaceButtons({ row, index, rows, busy, onPlace }) {
  const last = index === rows.length - 1;
  const moves = [
    { label: "Move to top", icon: ArrowUpToLine, off: index === 0, before: rows[0]?.visitId },
    { label: "Move up", icon: ArrowUp, off: index === 0, before: rows[index - 1]?.visitId },
    { label: "Move down", icon: ArrowDown, off: last, before: rows[index + 2]?.visitId ?? null },
  ];
  return moves.map(({ label, icon, off, before }) => (
    <button
      key={label}
      type="button"
      className="qm-icon"
      disabled={busy || off}
      aria-label={`${label}: ${row.name}`}
      title={label}
      onClick={() => onPlace(row, before)}
    >
      <Ico as={icon} />
    </button>
  ));
}

function PatientCard({ row, index, rows, busy, dropBefore, dragging, drag, onStage, onPlace }) {
  return (
    <li
      className={`qm-card${dragging ? " is-dragging" : ""}${dropBefore ? " is-drop-before" : ""}`}
      draggable={!busy}
      data-visit={row.visitId}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", row.name);
        drag.start(row);
      }}
      onDragEnd={drag.end}
    >
      <div className="qm-card__top">
        <span className="qm-grip" aria-hidden="true">
          <GripVertical size={16} />
        </span>
        <div className="qm-who">
          <strong>{row.name}</strong>
          <span>
            {[row.fileNo, row.sex, row.age != null && `${row.age} yrs`].filter(Boolean).join(" · ")}
          </span>
        </div>
        {row.token == null ? (
          <span className="qm-notoken">No token</span>
        ) : (
          <TokenChip token={row.token} />
        )}
      </div>
      <p className="qm-meta">
        {row.arrivedAt && <span>Arrived {istClock(row.arrivedAt)}</span>}
        <span>{row.moName ? doctorLabel(row.moName) : "No MO assigned"}</span>
        <span>Floor: {row.floorStatus}</span>
        {row.moved && <span className="qm-moved">Moved by hand</span>}
      </p>
      <div className="qm-actions">
        {STAGE_ACTIONS[row.stage].map(({ stage, label, icon, primary }) => (
          <button
            key={stage}
            type="button"
            className={`qm-btn${primary ? " qm-btn--primary" : ""}`}
            disabled={busy}
            aria-label={`${label}: ${row.name}`}
            onClick={() => onStage(row, stage)}
          >
            <Ico as={icon} /> {label}
          </button>
        ))}
        {row.stage === "waiting" && (
          <span className="qm-place">
            <PlaceButtons row={row} index={index} rows={rows} busy={busy} onPlace={onPlace} />
          </span>
        )}
      </div>
    </li>
  );
}

const beforeIdAt = (e, rows) => {
  const cards = [...e.currentTarget.querySelectorAll("[data-visit]")];
  const at = cards.findIndex((card) => {
    const box = card.getBoundingClientRect();
    return e.clientY < box.top + box.height / 2;
  });
  return at === -1 ? null : rows[at].visitId;
};

function QueueColumn({ column, rows, busy, dragged, drag, onStage, onPlace }) {
  const [over, setOver] = useState(null);
  const sortable = column.stage === "waiting";
  const accepts = !!dragged && !busy && (sortable || dragged.stage !== column.stage);

  const drop = (e) => {
    e.preventDefault();
    const row = dragged;
    setOver(null);
    drag.end();
    if (!accepts) return;
    if (!sortable) return onStage(row, column.stage);
    const before = beforeIdAt(e, rows);
    const from = rows.findIndex((r) => r.visitId === row.visitId);
    const unchanged =
      from !== -1 && (before === row.visitId || before === (rows[from + 1]?.visitId ?? null));
    if (!unchanged) onPlace(row, before);
  };

  return (
    <section
      className={`qm-col qm-col--${column.stage}${accepts && over ? " is-over" : ""}`}
      aria-label={QUEUE_STAGE_LABEL[column.stage]}
      onDragOver={(e) => {
        if (!accepts) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        const before = sortable ? beforeIdAt(e, rows) : null;
        if (over?.before !== before) setOver({ before });
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOver(null);
      }}
      onDrop={drop}
    >
      <h2>
        {QUEUE_STAGE_LABEL[column.stage]} <span className="qm-count">{rows.length}</span>
      </h2>
      {rows.length === 0 ? (
        <p className="qm-empty">{column.empty}</p>
      ) : (
        <ul>
          {rows.map((row, index) => (
            <PatientCard
              key={row.visitId}
              row={row}
              index={index}
              rows={rows}
              busy={busy}
              dragging={dragged?.visitId === row.visitId}
              dropBefore={accepts && over?.before === row.visitId}
              drag={drag}
              onStage={onStage}
              onPlace={onPlace}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export default function QueueManagePage() {
  const live = useQueueLive();
  const { data, isLoading, isError, refetch } = useQueueManager(live);
  const setStage = useSetQueueStage();
  const place = usePlaceInQueue();
  const reset = useResetQueueOrder();
  const [dragged, setDragged] = useState(null);
  const drag = { start: setDragged, end: () => setDragged(null) };
  const busy = setStage.isPending || place.isPending || reset.isPending;
  const failed = (e) => toast(errorOf(e, "The queue was not changed. Try again."), "error");

  const onStage = (row, stage) =>
    setStage.mutate(
      { visitId: row.visitId, stage },
      {
        onSuccess: () => toast(`${row.name}: ${QUEUE_STAGE_LABEL[stage]}`),
        onError: failed,
      },
    );
  const onPlace = (row, beforeVisitId) =>
    place.mutate(
      { visitId: row.visitId, beforeVisitId },
      {
        onSuccess: (result) => toast(`${row.name} is now number ${result.place} in the queue`),
        onError: failed,
      },
    );

  const anyMoved = data?.waiting.some((row) => row.moved);

  return (
    <div className="gf qm">
      <StationBar
        icon={<Ico as={MonitorUp} size={16} />}
        title="Queue screen"
        sub={data?.doctorName ? `${doctorLabel(data.doctorName)} — today` : undefined}
        info="Changes here only update the hospital screen. They do not move the patient at the doctor, MO, prescription or pharmacy stations."
        stale={live === false}
        failed={isError}
        showStations={false}
      >
        <button
          type="button"
          className="station-bar-btn"
          disabled={!anyMoved || busy}
          onClick={() =>
            reset.mutate(undefined, {
              onSuccess: () => toast("The queue is back in token order"),
              onError: failed,
            })
          }
        >
          <Ico as={ListRestart} /> Back to token order
        </button>
        <Link className="station-bar-btn" to="/queue-screen" target="_blank" rel="noopener">
          <Ico as={Monitor} /> Open screen
        </Link>
      </StationBar>
      <main className="qm-page" aria-busy={busy}>
        {isLoading ? (
          <LoadingRows label="Loading the queue" rows={6} />
        ) : !data ? (
          <div role="alert">
            <LabEmpty
              icon={TriangleAlert}
              title="Unable to load the queue"
              action={{ label: "Try again", onClick: () => refetch() }}
            >
              Please try again. If the problem continues, contact an administrator.
            </LabEmpty>
          </div>
        ) : (
          <>
            <div className="qm-cols">
              {COLUMNS.map((column) => (
                <QueueColumn
                  key={column.stage}
                  column={column}
                  rows={data[column.list]}
                  busy={busy}
                  dragged={dragged}
                  drag={drag}
                  onStage={onStage}
                  onPlace={onPlace}
                />
              ))}
            </div>
            {data.done.length > 0 && (
              <details className="qm-done">
                <summary>Done today ({data.done.length})</summary>
                <ul>
                  {data.done.map((row) => (
                    <PatientCard
                      key={row.visitId}
                      row={row}
                      busy={busy}
                      dragging={dragged?.visitId === row.visitId}
                      drag={drag}
                      onStage={onStage}
                    />
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </main>
    </div>
  );
}

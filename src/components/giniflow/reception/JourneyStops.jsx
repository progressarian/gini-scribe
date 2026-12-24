import { Check, CircleSlash, Clock, MapPin, Undo2, X } from "lucide-react";
import Ico from "../Ico";
import { MoveButtons } from "../JourneyBuilder";

const STATUS_LABEL = {
  pending: "Pending",
  in_progress: "In progress",
  done: "Done",
  skipped: "Skipped",
};

const FINISHED = ["done", "skipped"];

const statusLabel = (status) => STATUS_LABEL[status] || status.replace(/_/g, " ");

const follows = (step) => step.source === "template" || step.source === "auto";

const blockerOf = (steps, index) =>
  follows(steps[index])
    ? steps.slice(0, index).find((earlier) => !FINISHED.includes(earlier.status))
    : null;

function StatusPill({ status, children }) {
  return (
    <span className="rec-jr__pill" data-status={status}>
      {children || statusLabel(status)}
    </span>
  );
}

function StepState({ step, blocker, finished, busy, onStatus }) {
  if (finished) {
    return step.status === "skipped" ? (
      <StatusPill status="skipped">Not done{step.skipNote ? ` · ${step.skipNote}` : ""}</StatusPill>
    ) : (
      <StatusPill status={step.status} />
    );
  }
  if (step.status === "skipped" && step.skipNote) {
    return <StatusPill status="skipped">Skipped · {step.skipNote}</StatusPill>;
  }
  if (step.manual && step.status === "done") {
    return (
      <button
        type="button"
        className="st-btn st-btn-ghost"
        disabled={busy}
        title="Mark it not done again"
        onClick={() => onStatus(step.stepId, "pending")}
      >
        <Ico as={Undo2} size={12} /> Undo done
      </button>
    );
  }
  if (step.manual && !blocker) {
    return (
      <button
        type="button"
        className="st-btn st-btn-grn"
        disabled={busy}
        onClick={() => onStatus(step.stepId, "done")}
      >
        <Ico as={Check} size={12} /> Mark done
      </button>
    );
  }
  if (step.manual) return <StatusPill status="waiting">After {blocker.name}</StatusPill>;
  return <StatusPill status={step.status} />;
}

function Node({ status, children }) {
  return (
    <span className="rec-jr__node" aria-hidden="true">
      {status === "done" ? (
        <Ico as={Check} size={14} />
      ) : status === "skipped" ? (
        <Ico as={CircleSlash} size={14} />
      ) : (
        children
      )}
    </span>
  );
}

export function JourneySummary({ journey, skippedCount }) {
  const percent = journey.totalCount
    ? Math.round((journey.doneCount / journey.totalCount) * 100)
    : 0;
  const at = journey.currentStep
    ? { label: "Now", name: journey.currentStep }
    : journey.nextStep
      ? { label: "Next", name: journey.nextStep }
      : null;
  return (
    <section className="rec-jr-sum" aria-label="Journey progress">
      <div className="rec-jr-sum__top">
        <p className="rec-jr-sum__count">
          <strong>{journey.doneCount}</strong> of {journey.totalCount} stops done
        </p>
        <span className="rec-jr-sum__percent">{percent}%</span>
      </div>
      <div
        className="rec-jr-sum__bar"
        role="progressbar"
        aria-label="Stops done"
        aria-valuemin={0}
        aria-valuemax={journey.totalCount}
        aria-valuenow={journey.doneCount}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      <div className="rec-jr-sum__facts">
        <span>
          <Ico as={Clock} size={13} /> About {journey.plannedTotalMin} min planned
        </span>
        {at && (
          <span className="rec-jr-sum__at">
            <Ico as={MapPin} size={13} /> {at.label}: <strong>{at.name}</strong>
          </span>
        )}
        {skippedCount > 0 && (
          <span>
            <Ico as={CircleSlash} size={13} /> {skippedCount} skipped
          </span>
        )}
      </div>
    </section>
  );
}

export function FloorStops({ stops, timeOf }) {
  return (
    <ol className="rec-jr">
      {stops.map((stop) => {
        const status = stop.isCurrent ? "in_progress" : "done";
        return (
          <li className="rec-jr__step" data-status={status} key={stop.status}>
            <Node status={status}>
              <Ico as={MapPin} size={13} />
            </Node>
            <div className="rec-jr__body">
              <span className="rec-jr__name">{stop.label}</span>
            </div>
            <span className="rec-jr__min">{timeOf(stop.enteredAt)}</span>
            <StatusPill status={status}>{stop.isCurrent ? "Now" : "Done"}</StatusPill>
          </li>
        );
      })}
    </ol>
  );
}

const addedHere = (step) => step.source === "added" || step.source === "custom";

function StepEdit({ step, index, count, busy, onMove, onRemove }) {
  return (
    <span className="jbuild-step__acts">
      <MoveButtons
        name={step.name}
        index={index}
        count={count}
        disabled={busy}
        onMove={(by) => onMove(index, by)}
      />
      {addedHere(step) && (
        <button
          type="button"
          className="jbuild-icon jbuild-icon--remove"
          disabled={busy}
          title="Remove step"
          aria-label={`Remove ${step.name}`}
          onClick={() => onRemove(step)}
        >
          <Ico as={X} size={16} />
        </button>
      )}
    </span>
  );
}

export default function JourneyStops({
  steps,
  finished,
  busy,
  onStatus,
  editing = false,
  onMove,
  onRemove,
}) {
  return (
    <ol className="rec-jr">
      {steps.map((step, index) => (
        <li className="rec-jr__step" data-status={step.status} key={step.stepId}>
          <Node status={step.status}>{index + 1}</Node>
          <div className="rec-jr__body">
            <span className="rec-jr__name">{step.name}</span>
            {step.staffName && <span className="rec-jr__staff">{step.staffName}</span>}
          </div>
          <span className="rec-jr__min">
            <Ico as={Clock} size={12} /> {step.minutes}m
          </span>
          {editing ? (
            <>
              <StatusPill status={step.status} />
              <StepEdit
                step={step}
                index={index}
                count={steps.length}
                busy={busy}
                onMove={onMove}
                onRemove={onRemove}
              />
            </>
          ) : (
            <StepState
              step={step}
              blocker={blockerOf(steps, index)}
              finished={finished}
              busy={busy}
              onStatus={onStatus}
            />
          )}
        </li>
      ))}
    </ol>
  );
}

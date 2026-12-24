import { Pause, Play, Square } from "lucide-react";
import { hasNotStarted, isSampleBreak } from "../../../shared/giniflowStatus";
import Ico from "./Ico";

const ACTIONS = {
  stop: {
    label: "Stop",
    icon: Square,
    title: "They left before anyone saw them — stop their clock until they come back",
  },
  restart: {
    label: "Restart",
    icon: Play,
    title: "They are back — their wait starts again from now",
  },
  pause: {
    label: "Pause",
    icon: Pause,
    title: "They have stepped out — hold their clocks until they are back",
  },
  resume: {
    label: "Resume",
    icon: Play,
    title: "They are back — the break is left out of their waiting time",
  },
};

const actionFor = ({ status, pausedAt, pausedReason }) => {
  const fresh = hasNotStarted(status);
  if (!pausedAt) return fresh ? ACTIONS.stop : ACTIONS.pause;
  const back = fresh ? ACTIONS.restart : ACTIONS.resume;
  return isSampleBreak(pausedReason) ? { ...back, label: "Back" } : back;
};

export default function BreakButton({ visit, onToggle, disabled, iconOnly = false, className }) {
  const { label, icon, title } = actionFor(visit);
  return (
    <button
      type="button"
      className={className}
      title={title}
      aria-label={`${label} ${visit.name}`}
      disabled={disabled}
      onClick={() => onToggle(visit)}
    >
      <Ico as={icon} size={13} />
      {!iconOnly && ` ${label}`}
    </button>
  );
}

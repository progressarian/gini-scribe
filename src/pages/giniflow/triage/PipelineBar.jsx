import {
  CalendarDays,
  CalendarX,
  CircleCheck,
  FileUp,
  FlaskConical,
  Layers,
  LogIn,
  UserCheck,
} from "lucide-react";
import { FilterTiles } from "../../../components/giniflow/lab/LabStageTiles";
import InfoTip from "../../../components/ui/InfoTip";

const STEP_ICONS = {
  total: CalendarDays,
  lab_reports_in: FlaskConical,
  reports_uploaded: FileUp,
  data_complete: CircleCheck,
  categorised: Layers,
  assigned: UserCheck,
  checked_in: LogIn,
  no_show_cancel: CalendarX,
};

const HAS_PENDING = ["categorised", "assigned"];

export default function PipelineBar({ steps, active, onSelect, total }) {
  const infoOf = (step) =>
    HAS_PENDING.includes(step.key) && total
      ? `${step.sub} · ${total - step.count} pending`
      : step.sub;
  const tiles = steps.map(({ sub, ...step }) => ({
    ...step,
    icon: STEP_ICONS[step.key] || Layers,
  }));
  return (
    <div className="tri-steps">
      <FilterTiles
        ready
        label="Day readiness — select a step to filter"
        tiles={tiles}
        value={active}
        onChange={(key) => onSelect(key === "all" ? null : key)}
      />
      <InfoTip label="these counts">
        <dl className="tri-steps__info">
          {steps.map((step) => (
            <div key={step.key}>
              <dt>{step.label}</dt>
              <dd>{infoOf(step)}</dd>
            </div>
          ))}
        </dl>
        Select a count to see only those patients.
      </InfoTip>
    </div>
  );
}

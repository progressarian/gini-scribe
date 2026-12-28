import { Check, CircleDashed, CircleMinus, Clock, Microscope, UserCheck } from "lucide-react";
import Ico from "../Ico";
import { TEST_PILL } from "../../../../shared/labTestStates.js";
import "./TestPills.css";

const PILLS = {
  [TEST_PILL.in]: { icon: Check, badge: "b-grn", label: "result in" },
  [TEST_PILL.review]: { icon: UserCheck, badge: "b-amb", label: "value came, needs approval" },
  [TEST_PILL.running]: { icon: Microscope, badge: "b-pu", label: "processing, result not in yet" },
  [TEST_PILL.missing]: { icon: CircleMinus, badge: "b-ink", label: "finished without this result" },
  [TEST_PILL.outside]: { icon: Clock, badge: "b-ink", label: "with the outside lab" },
  [TEST_PILL.idle]: { icon: CircleDashed, badge: "b-ink", label: "not processing yet" },
};

export default function TestPills({ tests, outsourced = [], onPick }) {
  if (!tests.length) return <span>No tests listed</span>;
  const marked = new Set(outsourced);
  return (
    <ul className="lab-pills" aria-label="Tests">
      {tests.map(({ name, state, got, total }, index) => {
        const pill = PILLS[state];
        const count = state === TEST_PILL.running && got > 0 ? ` ${got}/${total}` : "";
        const look = {
          className: `badge lab-pill ${pill.badge}`,
          title: `${name} — ${pill.label}`,
        };
        const content = (
          <>
            <Ico as={pill.icon} size={12} />
            <span>
              {name}
              {marked.has(name) && " · Outsourced"}
              {count}
              <span className="lab-sr"> — {pill.label}</span>
            </span>
          </>
        );
        const key = `${name}-${index}`;
        return onPick ? (
          <li key={key}>
            <button type="button" aria-haspopup="dialog" onClick={() => onPick(name)} {...look}>
              {content}
            </button>
          </li>
        ) : (
          <li key={key} {...look}>
            {content}
          </li>
        );
      })}
    </ul>
  );
}

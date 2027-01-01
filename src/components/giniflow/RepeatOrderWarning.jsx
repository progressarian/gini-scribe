import { TriangleAlert } from "lucide-react";
import Ico from "./Ico";
import { formatDate } from "../../../shared/dateFormat.js";
export const todayLabel = (today) =>
  today
    ? today.billedOn
      ? `Billed today · ${formatDate(today.billedOn)}`
      : "Ordered today"
    : null;

export function TodayTag({ today }) {
  const label = todayLabel(today);
  return label ? <span className="tst-today">{label}</span> : null;
}

export default function RepeatOrderWarning({ names, catalog, urgency }) {
  if (urgency !== "today") return null;
  const byName = new Map((catalog || []).map((test) => [test.name, test]));
  const repeats = names.map((name) => byName.get(name)).filter((test) => test?.today);
  if (!repeats.length) return null;

  return (
    <div className="tst-repeat" role="status">
      <strong>
        <Ico as={TriangleAlert} size={13} /> {repeats.length} of the selected{" "}
        {repeats.length === 1 ? "test was" : "tests were"} already done today
      </strong>
      <ul>
        {repeats.map((test) => (
          <li key={test.name}>
            {test.name} —{" "}
            {test.today.billedOn
              ? `already billed on ${formatDate(test.today.billedOn)}`
              : "already ordered today"}
          </li>
        ))}
      </ul>
      <span>
        Ordering again makes it a repeat test: the patient is charged again once reception adds it
        to the bill.
      </span>
    </div>
  );
}

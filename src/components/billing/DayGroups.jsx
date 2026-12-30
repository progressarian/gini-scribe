import { Fragment } from "react";
import { TriangleAlert } from "lucide-react";
import { formatWeekdayDate } from "../../../shared/dateFormat.js";

const dayLabel = (day) => formatWeekdayDate(day);

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function daySummary(day, days = []) {
  const counts = days.find((d) => d.day === day);
  if (!counts) return dayLabel(day);
  return [
    dayLabel(day),
    plural(counts.total, "request"),
    counts.waiting ? `${counts.waiting} waiting` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export default function DayGroups({ rows, days, columns, renderRow }) {
  let lastDay = null;
  return rows.map((row) => {
    const header =
      row.day !== lastDay ? (
        <tr className="dri-day">
          <th colSpan={columns} scope="colgroup">
            {daySummary(row.day, days)}
          </th>
        </tr>
      ) : null;
    lastDay = row.day;
    return (
      <Fragment key={row.id}>
        {header}
        {renderRow(row)}
      </Fragment>
    );
  });
}

export function OlderWaiting({ count, onShow }) {
  if (!count) return null;
  return (
    <div className="dri-older" role="status">
      <TriangleAlert size={15} aria-hidden="true" />
      <span>
        {plural(count, "request")} from earlier days {count === 1 ? "is" : "are"} still waiting.
      </span>
      <button type="button" className="flow-btn flow-btn-ghost flow-btn-mini" onClick={onShow}>
        Show them
      </button>
    </div>
  );
}

import { useId, useState } from "react";
import {
  ChartLine,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  Minus,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  X,
} from "lucide-react";
import useDialog from "../../../components/billing/useDialog";
import Ico from "../../../components/giniflow/Ico";
import LoadingRows from "../../../components/giniflow/LoadingRows";
import { countOf, dayText } from "../../../components/giniflow/lab/labDisplay";
import { useTrend } from "../../../queries/hooks/useGiniflowDoctor";
import TrendChart from "./TrendChart";
import { changeBetween, readingText, spanText, statsOf, withUnit } from "./trendNumbers";
import "./trendModal.css";

const STATUS = {
  target: {
    good: { label: "At target", icon: CircleCheck },
    warn: { label: "Near target", icon: TriangleAlert },
    bad: { label: "Off target", icon: TriangleAlert },
  },
  range: {
    good: { label: "In normal range", icon: CircleCheck },
    bad: { label: "Outside normal range", icon: TriangleAlert },
  },
};

const MOVEMENT = { better: "Better", worse: "Worse", stable: "Stable" };

function Change({ change, movement }) {
  if (!change) return "—";
  const icon = change.same ? Minus : change.up ? TrendingUp : TrendingDown;
  const text = change.same ? "No change" : `${change.up ? "Up" : "Down"} ${change.size}`;
  return (
    <span className={`trend-change trend-change--${movement || "none"}`}>
      <Ico as={icon} size={14} /> {text}
      {MOVEMENT[movement] && !change.same ? ` · ${MOVEMENT[movement]}` : ""}
    </span>
  );
}

function Latest({ trend, stats }) {
  const status = STATUS[trend.goal?.kind]?.[trend.status];
  return (
    <div className="trend-latest">
      <div>
        <div className="trend-latest__label">Latest · {dayText(stats.latest.date)}</div>
        <div className="trend-latest__value">
          {readingText(stats.latest)} <span>{trend.unit}</span>
        </div>
      </div>
      <div className="trend-latest__side">
        {status && (
          <span className={`trend-status trend-status--${trend.status}`}>
            <Ico as={status.icon} size={14} /> {status.label}
          </span>
        )}
        {trend.goal && (
          <span className="trend-goal">
            {trend.goal.kind === "target" ? "Target" : "Normal range"}{" "}
            {withUnit(trend.goal.text, trend.unit)}
          </span>
        )}
      </div>
    </div>
  );
}

function Stats({ trend, stats }) {
  const readings = [
    ["First", stats.first],
    ["Lowest", stats.lowest],
    ["Highest", stats.highest],
  ];
  return (
    <dl className="trend-stats">
      <div>
        <dt>Since previous</dt>
        <dd>
          <Change change={changeBetween(stats.previous, stats.latest)} movement={trend.movement} />
        </dd>
        <dd className="trend-stats__day">from {readingText(stats.previous)}</dd>
      </div>
      {readings.map(([label, point]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{readingText(point)}</dd>
          <dd className="trend-stats__day">{dayText(point.date)}</dd>
        </div>
      ))}
    </dl>
  );
}

function ReadingsTable({ id, label, trend }) {
  const newestFirst = [...trend.series].reverse();
  return (
    <div id={id} className="trend-table">
      <table aria-label={`${label} readings, newest first`}>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Reading</th>
            <th scope="col">Change</th>
            <th scope="col">Source</th>
          </tr>
        </thead>
        <tbody>
          {newestFirst.map((point, index) => (
            <tr key={point.date}>
              <td>{dayText(point.date)}</td>
              <td className="trend-table__value">{withUnit(readingText(point), trend.unit)}</td>
              <td>
                <Change change={changeBetween(newestFirst[index + 1], point)} />
              </td>
              <td>{point.source}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Readings({ label, trend }) {
  const tableId = useId();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="btn btn-g trend-toggle"
        aria-expanded={open}
        aria-controls={open ? tableId : undefined}
        onClick={() => setOpen(!open)}
      >
        <Ico as={open ? ChevronUp : ChevronDown} size={16} /> {open ? "Hide" : "Show"}{" "}
        {countOf(trend.series.length, "reading")}
      </button>
      {open && <ReadingsTable id={tableId} label={label} trend={trend} />}
    </>
  );
}

function Notice({ title, children }) {
  return (
    <div className="trend-notice">
      <Ico as={ChartLine} size={24} />
      <strong>{title}</strong>
      <span>{children}</span>
    </div>
  );
}

function TrendBody({ label, trend }) {
  const { series, otherUnit } = trend;
  const stats = series.length ? statsOf(series) : null;
  return (
    <>
      {!stats && (
        <Notice title="No readings to chart">
          No dated number is saved for {label} yet. Text-only results are not charted.
        </Notice>
      )}
      {stats && <Latest trend={trend} stats={stats} />}
      {series.length === 1 && (
        <Notice title="Only one reading so far">
          The chart appears once a second {label} reading is saved on another day.
        </Notice>
      )}
      {series.length > 1 && (
        <>
          <Stats trend={trend} stats={stats} />
          <TrendChart label={label} series={series} unit={trend.unit} goal={trend.goal} />
        </>
      )}
      {stats && <Readings label={label} trend={trend} />}
      {otherUnit > 0 && (
        <p className="trend-note">
          {countOf(otherUnit, "reading")} in a different unit {otherUnit === 1 ? "is" : "are"} not
          shown here.
        </p>
      )}
    </>
  );
}

export default function TrendModal({ visitId, patient, marker, onClose }) {
  const titleId = useId();
  const ref = useDialog(true, onClose);
  const { data, isLoading, isError, refetch } = useTrend(visitId, marker.key);
  const series = data?.series ?? [];

  return (
    <div className="tmodal open" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        className="tbox trend-box"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="tb-hd">
          <span className="trend-badge" aria-hidden="true">
            <Ico as={ChartLine} size={20} />
          </span>
          <div className="trend-title">
            <h2 id={titleId} className="tb-name">
              {marker.label} trend
            </h2>
            <div className="tb-meta">
              {[patient.name, patient.fileNo].filter(Boolean).join(" · ")}
              {series.length > 0 &&
                ` · ${countOf(series.length, "reading")} · ${spanText(statsOf(series))}`}
            </div>
          </div>
          <button type="button" className="tb-cls" onClick={onClose} aria-label="Close">
            <Ico as={X} size={18} />
          </button>
        </header>
        <div className="tb-body">
          {isLoading && <LoadingRows label="Loading the trend…" type="lines" rows={5} />}
          {isError && !data && (
            <div className="trend-notice" role="alert">
              <strong>Unable to load this trend</strong>
              <span>Please try again.</span>
              <button type="button" className="btn btn-g" onClick={() => refetch()}>
                Try again
              </button>
            </div>
          )}
          {data && <TrendBody label={marker.label} trend={data} />}
        </div>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  CalendarDays,
  ChartColumn,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Clock,
  Lightbulb,
  ListChecks,
  Stethoscope,
  Users,
  Workflow,
} from "lucide-react";
import DatePicker from "../../components/DatePicker";
import Dropdown from "../../components/ui/Dropdown";
import Ico from "../../components/giniflow/Ico";
import LoadingRows from "../../components/giniflow/LoadingRows";
import StationBar from "../../components/giniflow/StationBar";
import { Tile } from "../../components/giniflow/lab/LabStageTiles";
import {
  useGiniflowReportPatients,
  useGiniflowReports,
} from "../../queries/hooks/useGiniflowBoard";
import "../../styles/giniflow-station.css";
import "../../components/giniflow/lab/labRoom.css";
import "./FlowReportsPage.css";

const iso = (d) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

const PRESETS = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "last_7", label: "Last 7 days" },
  { value: "last_30", label: "Last 30 days" },
  { value: "week", label: "This week" },
  { value: "last_week", label: "Last week" },
  { value: "month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "custom", label: "Custom date / range…" },
];

function rangeFor(preset) {
  const now = new Date();
  const end = new Date(now);
  const start = new Date(now);
  if (preset === "week") start.setDate(now.getDate() - now.getDay());
  else if (preset === "last_week") {
    start.setDate(now.getDate() - now.getDay() - 7);
    end.setDate(now.getDate() - now.getDay() - 1);
  } else if (preset === "month") start.setDate(1);
  else if (preset === "last_month") {
    start.setMonth(now.getMonth() - 1, 1);
    end.setMonth(now.getMonth(), 0);
  } else if (preset === "yesterday") {
    start.setDate(now.getDate() - 1);
    end.setDate(now.getDate() - 1);
  } else if (preset === "last_7") start.setDate(now.getDate() - 6);
  else if (preset === "last_30") start.setDate(now.getDate() - 29);
  return { start: iso(start), end: iso(end) };
}

const dayText = (ymd, options) => new Date(`${ymd}T00:00:00`).toLocaleDateString("en-IN", options);

const rangeLabel = (start, end) => {
  const full = { day: "numeric", month: "short", year: "numeric" };
  return start === end ? dayText(start, full) : `${dayText(start, full)} → ${dayText(end, full)}`;
};

const pct = (n, d) => (d > 0 ? Math.round((n / d) * 100) : 0);

const BENCH_GOOD = 85;
const BENCH_WARN = 70;
const toneOf = (p) => (p >= BENCH_GOOD ? "good" : p >= BENCH_WARN ? "warn" : "bad");
const verdictOf = (p) =>
  p >= BENCH_GOOD ? "On target" : p >= BENCH_WARN ? "Slightly behind" : "Needs attention";

const MIN_CASES = 5;

const stepTiming = (b) => {
  const planned = Math.round(Number(b.avg_budget));
  const mean = Number(b.avg_actual);
  const med = b.median_actual == null ? null : Number(b.median_actual);
  const typical = Math.round(med != null ? med : mean);
  return { planned, mean, med, typical, extra: typical - planned };
};

const spanText = (minutes) => {
  const whole = Math.round(minutes);
  if (whole < 60) return `${whole} min`;
  const rest = whole % 60;
  return rest ? `${Math.floor(whole / 60)} h ${rest} min` : `${Math.floor(whole / 60)} h`;
};

const splitText = (consult, samplesOnly, fallback) =>
  samplesOnly > 0 ? `${consult} consultation · ${samplesOnly} samples only` : fallback;

const hourLabel = (hour) => `${hour % 12 || 12} ${hour % 24 < 12 ? "AM" : "PM"}`;

const STATION_ACTION = {
  checkin_to_vitals: "Add a vitals desk at peak hours",
  vitals: "Check vitals equipment and staffing",
  wait_sd: "Add an MO at peak hours",
  sd: "Have reports ready before the MO",
  wait_doctor: "Review consultant slots and start time",
  doctor: "Move work-up to the MO or raise the budget",
  wait_rx: "Add a second prescription desk",
  rx_explain: "Have prescriptions printed first",
  pharmacy: "Prepare medicines before the patient arrives",
  lab_total: "Check sample-to-analyser delays",
};
const MAX_FIXES = 3;
const DEFAULT_ACTION = "Review staffing at peak hours";

const stationVerdict = (b) => {
  const { extra } = stepTiming(b);
  if (Number(b.total_count) < MIN_CASES) return { tone: "none", text: "Too few cases" };
  if (extra > 0) return { tone: extra > 5 ? "bad" : "warn", text: `Over by ${extra} min` };
  return { tone: "good", text: "Within budget" };
};

const judged = (b) => Number(b.total_count) >= MIN_CASES && stepTiming(b).extra > 0;

const journeyTone = (minutes, target) =>
  minutes == null || !target ? "plan" : minutes > target ? "bad" : "good";

function fixesOf({ stations, hours, doctors, summary, notCompleted, includesToday }) {
  const fixes = stations
    .filter(judged)
    .slice(0, 2)
    .map((b) => ({
      key: b.station,
      tone: stationVerdict(b).tone,
      big: spanText(b.excess_minutes),
      unit: "extra waiting",
      name: b.step_name,
      action: STATION_ACTION[b.station] || DEFAULT_ACTION,
    }));

  const slowHour = hours
    .filter((h) => h.timed >= MIN_CASES)
    .reduce((worst, h) => (!worst || h.avg_visit_min > worst.avg_visit_min ? h : worst), null);
  if (slowHour && summary.avg_visit_min != null && slowHour.avg_visit_min > summary.avg_visit_min)
    fixes.push({
      key: "hour",
      tone: "warn",
      big: hourLabel(slowHour.key),
      unit: `arrivals take ${spanText(slowHour.avg_visit_min)}`,
      name: "Slowest arrival hour",
      action: "Add staff or spread slots for this hour",
    });

  const seen = doctors.filter((d) => d.seen >= MIN_CASES);
  const slowest = seen.reduce((a, d) => (!a || d.avg_wait_min > a.avg_wait_min ? d : a), null);
  const quickest = seen.reduce((a, d) => (!a || d.avg_wait_min < a.avg_wait_min ? d : a), null);
  if (seen.length > 1 && slowest.avg_wait_min - quickest.avg_wait_min >= 10)
    fixes.push({
      key: "doctor",
      tone: "warn",
      big: spanText(slowest.avg_wait_min),
      unit: "wait to be seen",
      name: slowest.key,
      action: "Review this consultant's slots and start time",
    });

  if (!includesToday && notCompleted > 0)
    fixes.push({
      key: "open",
      tone: "none",
      big: String(notCompleted),
      unit: "visits with no exit",
      name: "Not measured",
      action: "Mark every patient exited at the last station",
    });

  return fixes.slice(0, MAX_FIXES);
}

function Card({ id, icon, title, legend, children, className = "" }) {
  return (
    <section className={`frp-card ${className}`} aria-labelledby={id}>
      <div className="frp-card__head">
        <h2 id={id} className="frp-card__title">
          <span className="frp-card__ico">
            <Ico as={icon} size={15} />
          </span>
          {title}
        </h2>
        {legend}
      </div>
      {children}
    </section>
  );
}

function Legend({ items }) {
  return (
    <ul className="frp-legend">
      {items.map((item) => (
        <li key={item.label}>
          <span className={`frp-legend__key frp-legend__key--${item.tone}`} aria-hidden="true" />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

const STATUS_LEGEND = [
  { tone: "good", label: "Within budget" },
  { tone: "warn", label: "Slightly over" },
  { tone: "bad", label: "Over budget" },
  { tone: "mark", label: "Budget" },
];

function OnTimeRing({ percent, timed, late, target }) {
  const tone = timed ? toneOf(percent) : "plan";
  const radius = 52;
  const round = 2 * Math.PI * radius;
  return (
    <div className="frp-ring">
      <svg
        viewBox="0 0 128 128"
        className="frp-ring__svg"
        role="img"
        aria-label={`${percent}% on time`}
      >
        <circle className="frp-ring__track" cx="64" cy="64" r={radius} />
        <circle
          className={`frp-ring__arc frp-stroke--${tone}`}
          cx="64"
          cy="64"
          r={radius}
          strokeDasharray={`${(percent / 100) * round} ${round}`}
          transform="rotate(-90 64 64)"
        />
        <text x="64" y="62" className="frp-ring__val">
          {timed ? `${percent}%` : "—"}
        </text>
        <text x="64" y="82" className="frp-ring__lbl">
          on time
        </text>
      </svg>
      <div className="frp-ring__facts">
        <span className={`frp-pill frp-pill--${tone === "plan" ? "none" : tone}`}>
          {timed ? verdictOf(percent) : "No completed visits"}
        </span>
        <dl className="frp-facts">
          <div>
            <dt>On time</dt>
            <dd>{timed - late}</dd>
          </div>
          <div>
            <dt>Late</dt>
            <dd>{late}</dd>
          </div>
          <div>
            <dt>Target</dt>
            <dd>{target ? `${target} min` : "—"}</dd>
          </div>
        </dl>
      </div>
    </div>
  );
}

function JourneyStrip({ steps }) {
  if (!steps.length) return <p className="frp-empty">No completed station steps in this range.</p>;
  return (
    <ol className="frp-journey">
      {steps.map((b, index) => {
        const { planned, typical } = stepTiming(b);
        const verdict = stationVerdict(b);
        const scale = Math.max(planned * 2, typical, 1);
        return (
          <li
            key={b.station}
            className={`frp-step frp-step--${verdict.tone}`}
            title={`${b.step_name}: typical ${typical} min, budget ${planned} min, ${b.exceeded_count} of ${b.total_count} over`}
          >
            {index > 0 && <Ico as={ChevronRight} size={14} />}
            <div className="frp-step__box">
              <span className="frp-step__name">{b.step_name}</span>
              <span className="frp-step__val">
                {typical}
                <small>m</small>
                <span className="frp-step__of">of {planned}m</span>
              </span>
              <span className="frp-meter" aria-hidden="true">
                <span
                  className={`frp-meter__fill frp-fill--${verdict.tone}`}
                  style={{ width: `${Math.min(100, (typical / scale) * 100)}%` }}
                />
                <span className="frp-meter__mark" style={{ left: `${(planned / scale) * 100}%` }} />
              </span>
              <span className="frp-step__tag">{verdict.text}</span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function FixCards({ fixes }) {
  if (!fixes.length)
    return (
      <p className="frp-ok">
        <Ico as={CircleCheck} size={16} /> Nothing is over budget in this period.
      </p>
    );
  return (
    <ol className="frp-fixes">
      {fixes.map((fix, index) => (
        <li key={fix.key} className={`frp-fix frp-fix--${fix.tone}`}>
          <span className="frp-fix__rank">{index + 1}</span>
          <span className="frp-fix__name" title={fix.name}>
            {fix.name}
          </span>
          <span className="frp-fix__big">{fix.big}</span>
          <span className="frp-fix__unit">{fix.unit}</span>
          <span className="frp-fix__action">
            <Ico as={ArrowRight} size={13} /> {fix.action}
          </span>
        </li>
      ))}
    </ol>
  );
}

function HBars({ rows, empty }) {
  if (!rows.length) return <p className="frp-empty">{empty}</p>;
  const scale = Math.max(1, ...rows.map((row) => Math.max(row.value ?? 0, row.mark ?? 0)));
  return (
    <ul className="frp-hbars">
      {rows.map((row) => (
        <li key={row.key} className="frp-hbar" title={row.title}>
          <span className="frp-hbar__name" title={row.label}>
            {row.label}
          </span>
          <span className="frp-hbar__track">
            <span
              className={`frp-hbar__fill frp-fill--${row.tone}`}
              style={{ width: `${((row.value ?? 0) / scale) * 100}%` }}
            />
            {row.mark != null && (
              <span className="frp-meter__mark" style={{ left: `${(row.mark / scale) * 100}%` }} />
            )}
          </span>
          <span className="frp-hbar__val">{row.valueText}</span>
          {row.note && <span className="frp-hbar__note">{row.note}</span>}
        </li>
      ))}
    </ul>
  );
}

function Columns({ items, caption, unit = "", mark = null, markLabel }) {
  const scale = Math.max(1, mark ?? 0, ...items.map((item) => item.value ?? 0)) * 1.15;
  const every = Math.ceil(items.length / 12);
  return (
    <figure className="frp-cols">
      <figcaption>{caption}</figcaption>
      <div className="frp-cols__plot">
        {mark != null && (
          <span className="frp-cols__mark" style={{ bottom: `${(mark / scale) * 100}%` }}>
            <span>{markLabel}</span>
          </span>
        )}
        {items.map((item, index) => (
          <div key={item.key} className="frp-col" title={item.title}>
            <span className="frp-col__val">{item.value == null ? "" : `${item.value}${unit}`}</span>
            <span
              className={`frp-col__bar frp-fill--${item.tone}`}
              style={{ height: `${((item.value ?? 0) / scale) * 100}%` }}
            />
            <span className="frp-col__lbl">{index % every === 0 ? item.label : ""}</span>
          </div>
        ))}
      </div>
    </figure>
  );
}

const HOUR_LEGEND = [
  { tone: "soft", label: "Patients" },
  { tone: "deep", label: "Avg journey (min)" },
  { tone: "bad", label: "Over target" },
];

function PairedColumns({ items, target, selected, onSelect }) {
  const headroom = 1.15;
  const mostPatients = Math.max(1, ...items.map((item) => item.arrived)) * headroom;
  const longest = Math.max(1, target ?? 0, ...items.map((item) => item.journey ?? 0)) * headroom;
  return (
    <figure className="frp-cols">
      <div className="frp-cols__plot frp-cols__plot--pairs">
        {target != null && (
          <span className="frp-cols__mark" style={{ bottom: `${(target / longest) * 100}%` }}>
            <span>target {target}</span>
          </span>
        )}
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            className="frp-pair"
            title={`${item.title} — select to list these patients`}
            aria-pressed={selected === item.key}
            onClick={() => onSelect(item.key)}
          >
            <span className="frp-col">
              <span className="frp-col__val">{item.arrived}</span>
              <span
                className="frp-col__bar frp-fill--soft"
                style={{ height: `${(item.arrived / mostPatients) * 100}%` }}
              />
            </span>
            <span className="frp-col">
              <span className="frp-col__val">{item.journey ?? ""}</span>
              <span
                className={`frp-col__bar frp-fill--${item.tone === "bad" ? "bad" : "deep"}`}
                style={{ height: `${((item.journey ?? 0) / longest) * 100}%` }}
              />
            </span>
            <span className="frp-pair__lbl">{item.label}</span>
          </button>
        ))}
      </div>
    </figure>
  );
}

const ALL_HOURS = "all";

const checkInText = (iso, withDay) =>
  iso
    ? new Date(iso).toLocaleString("en-IN", {
        ...(withDay ? { day: "numeric", month: "short" } : {}),
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Asia/Kolkata",
      })
    : "—";

const slowestStep = (steps, stations) =>
  steps
    .map((step) => {
      const station = stations.find((entry) => entry.station === step.station);
      return station ? { label: station.label, over: step.minutes - station.budget } : null;
    })
    .filter((step) => step && step.over > 0)
    .sort((a, b) => b.over - a.over)[0];

function PatientBreakdown({ start, end, drill, onDrill, hours, cardRef }) {
  const open = drill !== null;
  const hour = drill === null || drill === ALL_HOURS ? null : drill;
  const { data, isLoading, isError, refetch } = useGiniflowReportPatients(start, end, hour, open);
  const stations = data?.stations || [];
  const patients = data?.patients || [];
  const target = data?.journey_target_min ?? null;
  const options = [
    { value: ALL_HOURS, label: "All arrival hours" },
    ...hours.map((h) => ({ value: String(h.key), label: `Checked in ${hourLabel(h.key)}` })),
  ];
  return (
    <section className="frp-card" aria-labelledby="frp-patients" ref={cardRef}>
      <div className="frp-card__head">
        <h2 id="frp-patients" className="frp-card__title">
          <span className="frp-card__ico">
            <Ico as={ListChecks} size={15} />
          </span>
          Patient by patient
        </h2>
        {open && (
          <Dropdown
            className="frp-period"
            value={String(drill)}
            options={options}
            onChange={(value) => onDrill(value === ALL_HOURS ? ALL_HOURS : Number(value))}
            ariaLabel="Arrival hour"
          />
        )}
      </div>
      {!open ? (
        <div className="frp-prompt">
          <p className="frp-empty">
            Select an hour in the chart above, or list every patient in this period.
          </p>
          <button type="button" className="frp-retry" onClick={() => onDrill(ALL_HOURS)}>
            Show all patients
          </button>
        </div>
      ) : isLoading ? (
        <LoadingRows label="Loading patients…" />
      ) : isError ? (
        <div className="frp-prompt">
          <p className="frp-empty">Couldn&apos;t load the patient list.</p>
          <button type="button" className="frp-retry" onClick={() => refetch()}>
            Try again
          </button>
        </div>
      ) : !patients.length ? (
        <p className="frp-empty">No consultation patients checked in then.</p>
      ) : (
        <>
          <div className="frp-tablewrap">
            <table className="frp-table frp-table--grid" aria-labelledby="frp-patients">
              <thead>
                <tr>
                  <th scope="col">Patient</th>
                  <th scope="col">Checked in</th>
                  <th scope="col">Consultant</th>
                  <th scope="col" className="frp-num">
                    Journey
                  </th>
                  {stations.map((station) => (
                    <th key={station.station} scope="col" className="frp-num frp-th--step">
                      {station.label}
                      <small>{station.budget}m</small>
                    </th>
                  ))}
                  <th scope="col">Slowest step</th>
                </tr>
              </thead>
              <tbody>
                {patients.map((patient) => {
                  const spent = new Map(patient.steps.map((step) => [step.station, step.minutes]));
                  const slowest = slowestStep(patient.steps, stations);
                  const late =
                    target != null && patient.minutes != null && patient.minutes > target;
                  return (
                    <tr key={patient.visit_id}>
                      <th scope="row" className="frp-clip" title={patient.patient_name}>
                        {patient.patient_name}
                        <small>{patient.file_no || "No file no"}</small>
                      </th>
                      <td>{checkInText(patient.checked_in_at, start !== end)}</td>
                      <td className="frp-clip" title={patient.doctor || ""}>
                        {patient.doctor || "—"}
                      </td>
                      <td className={`frp-num${late ? " frp-cell--over" : ""}`}>
                        {patient.minutes == null ? (
                          <span className="frp-pill frp-pill--none">{patient.status_label}</span>
                        ) : (
                          spanText(patient.minutes)
                        )}
                      </td>
                      {stations.map((station) => {
                        const minutes = spent.get(station.station);
                        const over = minutes != null && minutes > station.budget;
                        return (
                          <td
                            key={station.station}
                            className={`frp-num${over ? " frp-cell--over" : ""}`}
                            title={
                              over
                                ? `${minutes - station.budget} min over the ${station.budget} min budget`
                                : undefined
                            }
                          >
                            {minutes == null ? "—" : `${minutes}m`}
                          </td>
                        );
                      })}
                      <td>{slowest ? `${slowest.label} +${slowest.over}m` : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {data.total > patients.length && (
            <p className="frp-empty frp-note">
              Showing the {patients.length} longest journeys of {data.total}. Narrow the period or
              pick an hour to see the rest.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function DailyTable({ daily }) {
  return (
    <details className="frp-details">
      <summary>Show daily figures</summary>
      <div className="frp-tablewrap">
        <table className="frp-table" aria-label="Daily breakdown">
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col" className="frp-num">
                Arrived
              </th>
              <th scope="col" className="frp-num">
                Completed
              </th>
              <th scope="col" className="frp-num">
                Not completed
              </th>
              <th scope="col" className="frp-num">
                Avg journey
              </th>
              <th scope="col">On time</th>
              <th scope="col" className="frp-num">
                Over target
              </th>
              <th scope="col">Longest over target</th>
            </tr>
          </thead>
          <tbody>
            {daily.map((d) => {
              const p = pct(d.within_target, d.timed);
              return (
                <tr key={d.day}>
                  <th scope="row">
                    {dayText(d.day, { weekday: "short", day: "numeric", month: "short" })}
                  </th>
                  <td className="frp-num">{d.patients}</td>
                  <td className="frp-num">{d.completed}</td>
                  <td className="frp-num">{d.patients - d.completed}</td>
                  <td className="frp-num">
                    {d.avg_visit_min == null ? "—" : `${d.avg_visit_min} min`}
                  </td>
                  <td>
                    {d.timed ? (
                      <span className={`frp-pill frp-pill--${toneOf(p)}`}>{p}%</span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="frp-num">{d.breaches}</td>
                  <td className="frp-muted">
                    {d.worst_breach
                      ? `${d.worst_breach.patient_name} — ${d.worst_breach.mins} of ${d.worst_breach.max_time_min} min`
                      : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export default function FlowReportsPage() {
  const today = iso(new Date());
  const [preset, setPreset] = useState("today");
  const [customStart, setCustomStart] = useState(today);
  const [customEnd, setCustomEnd] = useState(today);

  const { start, end } = useMemo(() => {
    if (preset !== "custom") return rangeFor(preset);
    const a = customStart || today;
    const b = customEnd || a;
    return a <= b ? { start: a, end: b } : { start: b, end: a };
  }, [preset, customStart, customEnd, today]);

  const dayCount = useMemo(() => {
    const ms = new Date(`${end}T00:00:00`) - new Date(`${start}T00:00:00`);
    return Math.max(1, Math.round(ms / 86400000) + 1);
  }, [start, end]);
  const tooLong = dayCount > 92;

  const [drill, setDrill] = useState(null);
  const patientsRef = useRef(null);
  useEffect(() => setDrill(null), [start, end]);
  const showPatients = (value) => {
    setDrill(value);
    patientsRef.current?.scrollIntoView({ block: "nearest" });
  };

  const { data, isLoading, isError, refetch, isFetching } = useGiniflowReports(
    tooLong ? null : start,
    tooLong ? null : end,
  );

  const summary = data?.summary || {};
  const compliance = data?.compliance || [];
  const bottlenecks = data?.bottlenecks || [];
  const daily = data?.daily || [];
  const target = data?.journey_target_min ?? null;
  const timed = summary.timed || 0;
  const onTimePct = pct(timed - summary.breached, timed);
  const notCompleted = (summary.total_visits || 0) - (summary.completed || 0);
  const includesToday = end >= today;

  const hours = data?.by_hour || [];
  const doctors = data?.by_doctor || [];
  const stations = useMemo(
    () => [...bottlenecks].sort((a, b) => b.excess_minutes - a.excess_minutes),
    [bottlenecks],
  );
  const journeySteps = useMemo(
    () => [...bottlenecks].sort((a, b) => a.order - b.order),
    [bottlenecks],
  );
  const fixes = fixesOf({ stations, hours, doctors, summary, notCompleted, includesToday });
  const doctorBars = doctors
    .filter((d) => d.avg_wait_min != null)
    .sort((a, b) => b.avg_wait_min - a.avg_wait_min)
    .map((d) => ({
      key: d.key,
      label: d.key,
      value: d.avg_wait_min,
      tone: "plan",
      valueText: `${d.avg_wait_min}m`,
      note: `${d.arrived} pts`,
      title: `${d.arrived} patients · average journey ${d.avg_visit_min == null ? "—" : `${d.avg_visit_min} min`}`,
    }));
  const typeBars = [...compliance]
    .map((c) => ({ ...c, percent: pct(c.within_target, c.total) }))
    .sort((a, b) => a.percent - b.percent)
    .map((c) => ({
      key: c.visit_type_id,
      label: c.label,
      value: c.percent,
      mark: 100,
      tone: toneOf(c.percent),
      valueText: `${c.percent}%`,
      note: `${c.within_target}/${c.total}`,
      title: `${c.within_target} of ${c.total} finished within ${c.max_time_min} min`,
    }));
  const hourPairs = hours.map((h) => ({
    key: h.key,
    label: hourLabel(h.key),
    arrived: h.arrived,
    journey: h.avg_visit_min,
    tone: journeyTone(h.avg_visit_min, target),
    title: `${hourLabel(h.key)} · ${h.arrived} checked in · ${
      h.avg_visit_min == null
        ? "no completed visits yet"
        : `average journey ${h.avg_visit_min} min, ${h.within_target} of ${h.timed} on time`
    }`,
  }));
  const dayJourneys = daily.map((d) => ({
    key: d.day,
    label: dayText(d.day, { day: "numeric", month: "short" }),
    value: d.avg_visit_min,
    tone: journeyTone(d.avg_visit_min, target),
    title: `${d.patients} arrived · ${d.within_target} of ${d.timed} on time`,
  }));

  return (
    <div className="gf frp-room">
      <StationBar
        icon={<Ico as={ChartColumn} size={16} />}
        title="Day report"
        sub={`Wait times and bottlenecks · ${rangeLabel(start, end)} · ${dayCount} day${
          dayCount === 1 ? "" : "s"
        }${isFetching && !isLoading ? " · updating…" : ""}`}
        failed={isError}
        showStations={false}
        tools={
          <>
            {preset === "custom" && (
              <>
                <div className="frp-date">
                  <DatePicker
                    value={customStart}
                    maxDate={today}
                    clearable={false}
                    ariaLabel="From"
                    yearNav
                    onChange={setCustomStart}
                  />
                </div>
                <div className="frp-date">
                  <DatePicker
                    value={customEnd}
                    maxDate={today}
                    clearable={false}
                    ariaLabel="To"
                    yearNav
                    onChange={setCustomEnd}
                  />
                </div>
              </>
            )}
            <Dropdown
              className="frp-period"
              value={preset}
              options={PRESETS}
              onChange={setPreset}
              ariaLabel="Period"
            />
          </>
        }
      >
        <Link className="station-bar-btn" to="/giniflow/manager">
          <Ico as={Workflow} /> Flow board
        </Link>
      </StationBar>

      <main className="frp">
        {tooLong ? (
          <div className="frp-card frp-state">Choose a range of 92 days or fewer.</div>
        ) : isLoading ? (
          <div className="frp-card">
            <LoadingRows label="Loading report…" />
          </div>
        ) : isError ? (
          <div className="frp-card frp-state">
            <Ico as={CircleAlert} size={24} />
            <p>Couldn&apos;t load the report.</p>
            <button type="button" className="frp-retry" onClick={() => refetch()}>
              Try again
            </button>
          </div>
        ) : !summary.total_visits ? (
          <div className="frp-card frp-state">
            <Ico as={CalendarDays} size={24} />
            <p>No patients arrived in {rangeLabel(start, end)}.</p>
            <p className="frp-muted">Pick another period to see its report.</p>
          </div>
        ) : (
          <>
            <div className="lab-queue frp-tiles">
              <div className="stats lab-tiles" role="group" aria-label="Report totals">
                <Tile
                  ready
                  icon={Users}
                  tone="floor"
                  value={summary.total_visits}
                  label="Patients arrived"
                  sub={splitText(summary.consult_visits, summary.samples_only, "checked in")}
                />
                <Tile
                  ready
                  icon={CircleCheck}
                  tone="good"
                  value={summary.completed}
                  label="Completed"
                  sub={splitText(
                    summary.consult_completed,
                    summary.samples_only_completed,
                    "left after their visit",
                  )}
                />
                <Tile
                  ready
                  icon={CircleDashed}
                  tone={includesToday ? "floor" : "warn"}
                  value={notCompleted}
                  label="Not completed"
                  sub={includesToday ? "in building or no exit recorded" : "no exit recorded"}
                />
                <Tile
                  ready
                  icon={Clock}
                  tone="floor"
                  value={summary.avg_visit_min == null ? "—" : `${summary.avg_visit_min}m`}
                  label="Avg journey"
                  sub="check-in to exit"
                />
              </div>
            </div>

            <div className="frp-grid frp-grid--hero">
              <Card id="frp-ontime" icon={CircleCheck} title="Finished on time">
                <OnTimeRing
                  percent={onTimePct}
                  timed={timed}
                  late={summary.breached}
                  target={target}
                />
              </Card>
              <Card id="frp-fix" icon={Lightbulb} title="Fix first">
                <FixCards fixes={fixes} />
              </Card>
            </div>

            <Card
              id="frp-journey"
              icon={Workflow}
              title="Patient journey — typical minutes at each step"
              legend={<Legend items={STATUS_LEGEND} />}
            >
              <JourneyStrip steps={journeySteps} />
            </Card>

            <div className="frp-grid">
              <Card
                id="frp-hours"
                icon={Clock}
                title="By arrival hour"
                legend={<Legend items={HOUR_LEGEND} />}
              >
                {hours.length ? (
                  <PairedColumns
                    items={hourPairs}
                    target={target}
                    selected={drill}
                    onSelect={showPatients}
                  />
                ) : (
                  <p className="frp-empty">No check-in times recorded in this range.</p>
                )}
              </Card>
              <Card id="frp-doctors" icon={Stethoscope} title="Wait to be seen, by consultant">
                <HBars rows={doctorBars} empty="No consultations started in this range." />
              </Card>
            </div>

            <div className="frp-grid">
              <Card id="frp-types" icon={Users} title="On time, by appointment type">
                <HBars rows={typeBars} empty="No completed visits in this range." />
              </Card>
              <Card id="frp-daily" icon={CalendarDays} title="Day by day">
                {daily.length > 1 && (
                  <Columns
                    items={dayJourneys}
                    caption="Average journey (min)"
                    mark={target}
                    markLabel={target ? `target ${target}` : ""}
                  />
                )}
                <DailyTable daily={daily} />
              </Card>
            </div>

            <PatientBreakdown
              start={start}
              end={end}
              drill={drill}
              onDrill={showPatients}
              hours={hours}
              cardRef={patientsRef}
            />
          </>
        )}
      </main>
    </div>
  );
}

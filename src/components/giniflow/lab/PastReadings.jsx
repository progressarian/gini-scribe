import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  CalendarDays,
  ListTree,
  ChevronDown,
  ChevronUp,
  History,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import useBodyScrollLock from "../../../hooks/useBodyScrollLock";
import { useLabPatientReadings } from "../../../queries/hooks/useGiniflowLab";
import SearchBox from "../../ui/SearchBox";
import Ico from "../Ico";
import LoadingRows from "../LoadingRows";
import { HistoryFailed } from "./LabHistorySearch";
import LabViewTabs from "./LabViewTabs";
import PatientIdentity from "./PatientIdentity";
import ReadingsByDate from "./ReadingsByDate";
import ReadingValue from "./ReadingValue";
import { countOf, dayText } from "./labDisplay";
import "./PastReadings.css";

const SHOWN_FIRST = 5;

const VIEWS = [
  { key: "date", label: "By date", icon: CalendarDays },
  { key: "test", label: "By test", icon: ListTree },
];

const matches = (test, term) =>
  [test.name, ...test.readings.map((reading) => reading.testName)].some((name) =>
    name.toLowerCase().includes(term),
  );

const decimalsOf = (value) => value.split(".")[1]?.length || 0;

const changeSince = (reading, before) => {
  if (!before || reading.unit.toLowerCase() !== before.unit.toLowerCase()) return null;
  const change = Number(reading.value) - Number(before.value);
  if (!Number.isFinite(change)) return null;
  const digits = Math.max(decimalsOf(reading.value), decimalsOf(before.value));
  return { up: change > 0, same: change === 0, size: Math.abs(change).toFixed(digits) };
};

function Change({ reading, before }) {
  const change = changeSince(reading, before);
  if (!change) return "—";
  if (change.same) return "No change";
  return (
    <span className="past-rd__change">
      <Ico as={change.up ? TrendingUp : TrendingDown} /> {change.up ? "Up" : "Down"} {change.size}
    </span>
  );
}

function Reading({ reading, before, testName, latest }) {
  return (
    <tr className={latest ? "is-latest" : undefined}>
      <td>
        {dayText(reading.day)}
        {latest && <small>Latest</small>}
      </td>
      <td>
        <ReadingValue reading={reading} />
        {reading.testName.toLowerCase() !== testName.toLowerCase() && (
          <small>{reading.testName}</small>
        )}
      </td>
      <td>
        <Change reading={reading} before={before} />
      </td>
      <td>{reading.refRange || "—"}</td>
      <td>
        {reading.source}
        {reading.labNo && <small>Lab no. {reading.labNo}</small>}
      </td>
    </tr>
  );
}

function TestReadings({ test }) {
  const [all, setAll] = useState(false);
  const older = test.readings.length - SHOWN_FIRST;
  const shown = all ? test.readings : test.readings.slice(0, SHOWN_FIRST);
  return (
    <tbody>
      <tr className="past-rd__test">
        <th scope="rowgroup" colSpan={5}>
          {test.name} <span>{countOf(test.readings.length, "reading")}</span>
        </th>
      </tr>
      {shown.map((reading, index) => (
        <Reading
          key={reading.id}
          reading={reading}
          before={test.readings[index + 1]}
          testName={test.name}
          latest={index === 0}
        />
      ))}
      {older > 0 && (
        <tr>
          <td colSpan={5}>
            <button
              type="button"
              className="past-rd__more"
              aria-expanded={all}
              aria-label={`${all ? "Show fewer" : `Show ${older} older`} ${test.name} readings`}
              onClick={() => setAll(!all)}
            >
              <Ico as={all ? ChevronUp : ChevronDown} />{" "}
              {all ? "Show fewer" : `Show ${older} older`}
            </button>
          </td>
        </tr>
      )}
    </tbody>
  );
}

function ReadingsByTest({ tests }) {
  return (
    <table className="past-rd">
      <thead>
        <tr>
          <th scope="col">Date</th>
          <th scope="col">Result</th>
          <th scope="col">Change</th>
          <th scope="col">Normal range</th>
          <th scope="col">Source</th>
        </tr>
      </thead>
      {tests.map((test) => (
        <TestReadings key={test.key} test={test} />
      ))}
    </table>
  );
}

function ReadingsList({ patientId }) {
  const panelId = useId();
  const [view, setView] = useState("date");
  const [search, setSearch] = useState("");
  const { data, isLoading, isError, refetch } = useLabPatientReadings(patientId);
  if (isLoading) return <LoadingRows label="Loading past readings" rows={6} />;
  if (isError)
    return <HistoryFailed onRetry={refetch}>Unable to load the past readings.</HistoryFailed>;
  if (!data.tests.length)
    return (
      <p className="past-rd__empty">
        <Ico as={History} size={28} />
        <strong>No past readings</strong>
        No lab readings are saved for this patient yet.
      </p>
    );
  const term = search.trim().toLowerCase();
  const tests = term ? data.tests.filter((test) => matches(test, term)) : data.tests;
  return (
    <>
      <LabViewTabs
        tabs={VIEWS}
        view={view}
        onView={setView}
        label="Past readings view"
        panelId={panelId}
      />
      <div className="past-rd__bar">
        <SearchBox
          alwaysOpen
          value={search}
          onChange={setSearch}
          label="Search past readings by test name"
          placeholder="Search by test name"
        />
        <span role="status">{countOf(tests.length, "test")}, newest first</span>
      </div>
      {tests.length ? (
        <div
          key={view}
          id={panelId}
          className="past-rd__scroll"
          role="tabpanel"
          aria-label={view === "date" ? "Readings by date" : "Readings by test"}
          tabIndex={0}
        >
          {view === "date" ? <ReadingsByDate tests={tests} /> : <ReadingsByTest tests={tests} />}
        </div>
      ) : (
        <p className="past-rd__empty">
          <strong>No test matches “{search.trim()}”</strong>
          <button type="button" className="st-btn st-btn-g" onClick={() => setSearch("")}>
            Clear search
          </button>
        </p>
      )}
      {data.more && (
        <p className="past-rd__note">
          Only the newest readings are listed. Older ones are left out.
        </p>
      )}
    </>
  );
}

function ReadingsDialog({ patient, onClose }) {
  const titleId = useId();
  const closeRef = useRef(null);
  useBodyScrollLock();
  useEffect(() => {
    const opener = document.activeElement;
    closeRef.current?.focus();
    return () => opener?.focus?.();
  }, []);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape" || (e.target.matches?.("input") && e.target.value)) return;
      e.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return createPortal(
    <div
      className="gf gf-layer lab-room past-rd__layer"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-popover-layer=""
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="lab-pane past-rd__window">
        <header className="dp-head">
          <div className="dp-title-row">
            <button type="button" ref={closeRef} className="st-btn st-btn-g" onClick={onClose}>
              <Ico as={ArrowLeft} /> Back
            </button>
            <PatientIdentity
              name={patient.name}
              age={patient.age}
              sex={patient.sex}
              fileNo={patient.fileNo}
            />
          </div>
          <h2 id={titleId} className="dp-meta">
            Past readings
          </h2>
        </header>
        <div className="past-rd__body">
          <ReadingsList patientId={patient.patientId} />
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default function PastReadings({ patient }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="st-btn st-btn-g past-rd__open"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Ico as={History} /> Past readings
      </button>
      {open && <ReadingsDialog patient={patient} onClose={() => setOpen(false)} />}
    </>
  );
}

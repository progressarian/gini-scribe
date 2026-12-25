import { useState } from "react";
import { ClipboardList } from "lucide-react";
import { useAppPatientLogs } from "../../queries/hooks/useAppPatients";
import LoadFailed from "../billing/reportView/LoadFailed";
import Ico from "../giniflow/Ico";
import LoadingRows from "../giniflow/LoadingRows";
import { LabEmpty } from "../giniflow/lab/LabSection";
import { LOG_KINDS, dateTimeText, logDetail, logTitle, logWhen } from "./appPatientText";

const FIRST = 5;
const FETCH_LIMIT = 30;

function LogCard({ kind, logs }) {
  const [all, setAll] = useState(false);
  const shown = all ? logs : logs.slice(0, FIRST);
  return (
    <section className="appt-log" aria-label={kind.title}>
      <h3>
        <span className="appt-log__icon">
          <Ico as={kind.icon} size={14} />
        </span>
        {kind.title}
        <span className="lab-count">
          {logs.length}
          {logs.length === FETCH_LIMIT ? "+" : ""}
        </span>
      </h3>
      <ul>
        {shown.map((log, index) => (
          <li key={log.id ?? index}>
            <span className="appt-log__what">
              <strong>{logTitle(log)}</strong>
              {logDetail(log) ? <span>{logDetail(log)}</span> : null}
            </span>
            {logWhen(log) ? <time>{dateTimeText(logWhen(log))}</time> : null}
          </li>
        ))}
      </ul>
      {logs.length > FIRST ? (
        <button
          type="button"
          className="appt-log__more"
          aria-expanded={all}
          onClick={() => setAll((open) => !open)}
        >
          {all ? "Show fewer" : `Show all ${logs.length}`}
        </button>
      ) : null}
    </section>
  );
}

export default function PatientLogs({ patient }) {
  const logs = useAppPatientLogs(patient.genie_id);
  if (logs.isLoading) return <LoadingRows label="Loading the logged data" rows={3} />;
  if (logs.isError) {
    return (
      <LoadFailed
        title="Unable to load this patient's data"
        error={logs.error}
        onRetry={logs.refetch}
      />
    );
  }
  const kinds = LOG_KINDS.filter((kind) => logs.data[kind.key]?.length);
  if (!kinds.length) {
    return (
      <LabEmpty icon={ClipboardList} title="No data logged yet">
        This patient has not logged anything in the app.
      </LabEmpty>
    );
  }
  return (
    <div className="appt-logs">
      {kinds.map((kind) => (
        <LogCard key={kind.key} kind={kind} logs={logs.data[kind.key]} />
      ))}
    </div>
  );
}

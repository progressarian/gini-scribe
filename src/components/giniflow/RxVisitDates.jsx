import { useState } from "react";
import { fmtDate } from "../../utils/helpers";
import { useSaveRxVisitDates } from "../../queries/hooks/useGiniflowRx";
import EditNextVisit from "./EditNextVisit";
import "./RxVisitDates.css";

const shown = (iso) => (iso ? fmtDate(iso) : "Not set");

export default function RxVisitDates({ visitId, doctor, fromDate, dates, readOnly, onToast }) {
  const [editing, setEditing] = useState(false);
  const online = dates?.onlineConsult || { date: "", note: "" };

  if (editing) {
    return (
      <div className="rx-dates">
        <EditNextVisit
          visitId={visitId}
          fromDate={fromDate}
          required={false}
          title="📅 Change next visit & dates"
          doctor={doctor}
          useSave={useSaveRxVisitDates}
          onToast={onToast}
          saved={{
            date: dates?.nextVisitDate || "",
            interval: dates?.nextVisitInterval || "",
            labAtGini: dates?.labAtGini ?? null,
            labTestDate: dates?.labTestDate || "",
            onlineConsult: online,
          }}
        />
        <button type="button" className="btn-sm" onClick={() => setEditing(false)}>
          Done
        </button>
      </div>
    );
  }

  return (
    <div className="dp-sec rx-dates">
      <div className="dp-sec-title">📅 Next visit &amp; dates</div>
      <dl className="rx-dates-list">
        <div>
          <dt>Clinic visit</dt>
          <dd>{shown(dates?.nextVisitDate)}</dd>
        </div>
        <div>
          <dt>Lab tests at Gini</dt>
          <dd>{dates?.labAtGini ? shown(dates.labTestDate) : "No"}</dd>
        </div>
        <div>
          <dt>Online consultation</dt>
          <dd>
            {shown(online.date)}
            {online.date && online.note && <span className="rx-dates-note">{online.note}</span>}
          </dd>
        </div>
      </dl>
      {!readOnly && (
        <button type="button" className="btn-sm" onClick={() => setEditing(true)}>
          Change dates
        </button>
      )}
    </div>
  );
}

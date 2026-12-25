import { Fragment, useState } from "react";
import { ChevronRight, CircleCheck, CircleDashed } from "lucide-react";
import Ico from "../giniflow/Ico";
import PatientLogs from "./PatientLogs";
import { DATA_KINDS, dateText, dateTimeText } from "./appPatientText";

function DataChips({ counts }) {
  const kinds = DATA_KINDS.filter((kind) => counts?.[kind.key] > 0);
  if (!kinds.length) return <span className="is-zero">No data yet</span>;
  return (
    <ul className="appt-chips">
      {kinds.map((kind) => (
        <li key={kind.key}>
          <Ico as={kind.icon} size={12} /> {counts[kind.key]} {kind.label}
        </li>
      ))}
    </ul>
  );
}

function ProfileState({ complete }) {
  return (
    <span className={`appt-state${complete ? " appt-state--done" : ""}`}>
      <Ico as={complete ? CircleCheck : CircleDashed} size={12} />
      {complete ? "Complete" : "Incomplete"}
    </span>
  );
}

export default function AppPatientsTable({ rows }) {
  const [openId, setOpenId] = useState(null);
  return (
    <table className="brpt-table blist-table appt-table" aria-label="App patients">
      <thead>
        <tr>
          <th scope="col">Patient</th>
          <th scope="col">Phone</th>
          <th scope="col">Sex and birth date</th>
          <th scope="col">Registered</th>
          <th scope="col">Profile</th>
          <th scope="col">Logged data</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((patient) => {
          const open = openId === patient.genie_id;
          const name = patient.name || "No name";
          return (
            <Fragment key={patient.genie_id}>
              <tr className={open ? "is-open" : undefined}>
                <td>
                  <button
                    type="button"
                    className="appt-toggle"
                    aria-expanded={open}
                    aria-label={`${open ? "Hide" : "Show"} logged data of ${name}`}
                    onClick={() => setOpenId(open ? null : patient.genie_id)}
                  >
                    <Ico as={ChevronRight} size={15} />
                    <strong>{name}</strong>
                  </button>
                </td>
                <td className="blist-nowrap">{patient.phone || "—"}</td>
                <td className="blist-nowrap">
                  {[patient.sex, patient.dob ? dateText(patient.dob) : null]
                    .filter(Boolean)
                    .join(" · ") || "—"}
                </td>
                <td className="blist-nowrap">{dateTimeText(patient.created_at)}</td>
                <td>
                  <ProfileState complete={patient.profile_complete} />
                </td>
                <td>
                  <DataChips counts={patient.counts} />
                </td>
              </tr>
              {open ? (
                <tr className="appt-detail">
                  <td colSpan={6}>
                    <PatientLogs patient={patient} />
                  </td>
                </tr>
              ) : null}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

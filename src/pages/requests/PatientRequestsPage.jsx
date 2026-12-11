import { useState } from "react";
import Dropdown from "../../components/ui/Dropdown.jsx";
import SearchBox from "../../components/ui/SearchBox.jsx";
import RequestDetail from "./RequestDetail.jsx";
import { SAMPLE_REQUESTS, STATUSES } from "./sampleRequests.js";
import "../../styles/flow.css";
import "./PatientRequestsPage.css";

const FILTERS = [
  ["kind", "Service"],
  ["facility", "Facility"],
  ["urgency", "Urgency"],
  ["owner", "Owner"],
  ["source", "Source"],
];

const AGES = [
  { value: "", label: "Any age" },
  { value: "24", label: "Under 24 hours" },
  { value: "72", label: "Under 3 days" },
];

const EMPTY = { kind: "", facility: "", urgency: "", owner: "", source: "", age: "" };

const statusLabel = (value) => STATUSES.find((s) => s.value === value).label;

const optionsFor = (key, label) => [
  { value: "", label: `${label}: all` },
  ...[...new Set(SAMPLE_REQUESTS.map((r) => r[key]).filter(Boolean))].map((v) => ({
    value: v,
    label: v,
  })),
];

export default function PatientRequestsPage() {
  const [requests, setRequests] = useState(SAMPLE_REQUESTS);
  const [status, setStatus] = useState("");
  const [filters, setFilters] = useState(EMPTY);
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState(SAMPLE_REQUESTS[0].id);

  const term = q.trim().toLowerCase();
  const filtered = requests.filter(
    (r) =>
      FILTERS.every(([key]) => !filters[key] || r[key] === filters[key]) &&
      (!filters.age || r.ageHours < Number(filters.age)) &&
      (!term ||
        [r.id, r.service, r.patient, r.fileNo, r.phone].join(" ").toLowerCase().includes(term)),
  );
  const rows = filtered.filter((r) => !status || r.status === status);
  const open = rows.find((r) => r.id === openId);
  const count = (value) => filtered.filter((r) => !value || r.status === value).length;

  return (
    <main className="flow-root preq">
      <header className="preq__head">
        <div>
          <h1>Patient requests</h1>
          <p>Every booking and callback from the My Gini app. Sample data for layout review.</p>
        </div>
        <SearchBox
          alwaysOpen
          value={q}
          onChange={setQ}
          label="Search requests"
          placeholder="Name, file no. or request ID"
        />
      </header>

      <div className="preq__pills" role="group" aria-label="Filter by status">
        {[{ value: "", label: "All" }, ...STATUSES].map((s) => (
          <button
            key={s.value}
            type="button"
            aria-pressed={status === s.value}
            onClick={() => setStatus(s.value)}
          >
            {s.label} <span>{count(s.value)}</span>
          </button>
        ))}
      </div>

      <div className="preq__filters">
        {FILTERS.map(([key, label]) => (
          <Dropdown
            key={key}
            value={filters[key]}
            ariaLabel={label}
            options={optionsFor(key, label)}
            onChange={(v) => setFilters((f) => ({ ...f, [key]: v }))}
          />
        ))}
        <Dropdown
          value={filters.age}
          ariaLabel="Age"
          options={AGES}
          onChange={(age) => setFilters((f) => ({ ...f, age }))}
        />
      </div>

      <div className={open ? "preq__body preq__body--open" : "preq__body"}>
        <div className="preq__table">
          <table>
            <thead>
              <tr>
                <th scope="col">Request</th>
                <th scope="col">Patient</th>
                <th scope="col">Service</th>
                <th scope="col">Preferred date</th>
                <th scope="col">Status</th>
                <th scope="col">Owner</th>
                <th scope="col">Response time</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.id === openId ? "is-open" : undefined}>
                  <td>
                    <button type="button" className="preq-link" onClick={() => setOpenId(r.id)}>
                      {r.id}
                    </button>
                  </td>
                  <td>
                    <strong>{r.patient}</strong>
                    <small>{r.fileNo}</small>
                  </td>
                  <td>
                    {r.service}
                    <small>{r.source}</small>
                  </td>
                  <td>{r.preferred}</td>
                  <td>
                    <span className={`preq-status preq-status--${r.status}`}>
                      {statusLabel(r.status)}
                    </span>
                    {r.urgency === "Urgent" && <small className="preq-urgent">Urgent</small>}
                  </td>
                  <td>{r.owner || "Unassigned"}</td>
                  <td className={r.overdue ? "preq-urgent" : undefined}>{r.sla}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <p className="preq__empty">No requests match these filters.</p>}
        </div>
        {open && (
          <RequestDetail
            key={open.id}
            request={open}
            onUpdate={(next) => setRequests((all) => all.map((r) => (r.id === next.id ? next : r)))}
            onClose={() => setOpenId(null)}
          />
        )}
      </div>
    </main>
  );
}

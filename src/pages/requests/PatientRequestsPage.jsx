import { useState } from "react";
import {
  CalendarDays,
  ChevronRight,
  LayoutList,
  Phone,
  Plus,
  Table2,
  UserRound,
} from "lucide-react";
import Dropdown from "../../components/ui/Dropdown.jsx";
import SearchBox from "../../components/ui/SearchBox.jsx";
import CreateRequestDialog from "./CreateRequestDialog.jsx";
import RequestDetail from "./RequestDetail.jsx";
import RequestIcon from "./RequestIcon.jsx";
import RequestsSidebar from "./RequestsSidebar.jsx";
import { FACILITIES, ROUTING, SAMPLE_REQUESTS, STATUSES } from "./sampleRequests.js";
import "../../styles/flow.css";
import "./PatientRequestsPage.css";

const FILTERS = [
  ["kind", "Service"],
  ["urgency", "Priority"],
  ["owner", "Assigned to"],
  ["source", "Source"],
];

const AGES = [
  { value: "", label: "Any age" },
  { value: "24", label: "Under 24 hours" },
  { value: "72", label: "Under 3 days" },
];

const EMPTY = { kind: "", facility: "", urgency: "", owner: "", source: "", age: "" };

const statusLabel = (value) => STATUSES.find((s) => s.value === value).label;

const optionsFor = (requests, key, label) => [
  { value: "", label: `${label}: all` },
  ...[...new Set(requests.map((r) => r[key]).filter(Boolean))].map((v) => ({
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
  const [view, setView] = useState("cards");
  const [creating, setCreating] = useState(false);

  const term = q.trim().toLowerCase();
  const digits = term.replace(/\D/g, "");
  const matches = (r) =>
    !term ||
    [r.id, r.service, r.patient, r.fileNo].join(" ").toLowerCase().includes(term) ||
    (digits.length >= 4 && r.phone.replace(/\D/g, "").includes(digits));
  const filtered = requests.filter(
    (r) =>
      FILTERS.every(([key]) => !filters[key] || r[key] === filters[key]) &&
      (!filters.facility || r.facility === filters.facility) &&
      (!filters.age || r.ageHours < Number(filters.age)) &&
      matches(r),
  );
  const rows = filtered.filter((r) => !status || r.status === status);
  const open = requests.find((r) => r.id === openId);
  const count = (value) => filtered.filter((r) => !value || r.status === value).length;

  const create = (form) => {
    const id = `G${106 + requests.length - SAMPLE_REQUESTS.length}`;
    setRequests((all) => [
      {
        ...SAMPLE_REQUESTS[0],
        ...form,
        id,
        fileNo: "Not linked",
        about: "Not recorded",
        status: "new",
        urgency: "Routine",
        owner: ROUTING[form.kind],
        source: "Desk",
        consent: "To be confirmed with the patient",
        requestedOn: "Just now",
        preferred: "Not chosen",
        sla: "On time",
        overdue: false,
        ageHours: 0,
        summary: form.service,
        audit: [{ at: "Just now", text: `Created and sent to ${ROUTING[form.kind]}` }],
      },
      ...all,
    ]);
    setOpenId(id);
    setStatus("");
    setFilters(EMPTY);
    setQ("");
    setCreating(false);
  };

  return (
    <div className="flow-root preq">
      <RequestsSidebar count={requests.length} />
      <div className="preq__main">
        <div className="preq__bar">
          <Dropdown
            value={filters.facility}
            ariaLabel="Facility"
            options={[
              { value: "", label: "All facilities" },
              ...FACILITIES.map((f) => ({ value: f, label: f })),
            ]}
            onChange={(facility) => setFilters((f) => ({ ...f, facility }))}
          />
          <SearchBox
            alwaysOpen
            value={q}
            onChange={setQ}
            label="Search requests"
            placeholder="Name, request ID or mobile"
          />
        </div>

        <main id="requests">
          <header className="preq__head">
            <div>
              <h1>Patient Requests</h1>
              <p>All patient requests from My Gini: patients, family and public. Sample data.</p>
            </div>
            <button
              type="button"
              className="preq-btn preq-btn--primary"
              onClick={() => setCreating(true)}
            >
              <Plus size={18} aria-hidden="true" /> Create request
            </button>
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
                options={optionsFor(requests, key, label)}
                onChange={(v) => setFilters((f) => ({ ...f, [key]: v }))}
              />
            ))}
            <Dropdown
              value={filters.age}
              ariaLabel="Age"
              options={AGES}
              onChange={(age) => setFilters((f) => ({ ...f, age }))}
            />
            <div className="preq__views" role="group" aria-label="View">
              <button
                type="button"
                aria-label="Cards"
                aria-pressed={view === "cards"}
                onClick={() => setView("cards")}
              >
                <LayoutList size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Table"
                aria-pressed={view === "table"}
                onClick={() => setView("table")}
              >
                <Table2 size={18} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className={open ? "preq__body preq__body--open" : "preq__body"}>
            {rows.length === 0 ? (
              <p className="preq__empty">No requests match these filters.</p>
            ) : view === "cards" ? (
              <ul className="preq__cards">
                {rows.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      className="preq-card"
                      aria-current={r.id === openId ? "true" : undefined}
                      onClick={() => setOpenId(r.id)}
                    >
                      <RequestIcon kind={r.kind} />
                      <span className="preq-card__main">
                        <strong>{r.service}</strong>
                        <span>
                          {r.patient} ({r.fileNo})
                        </span>
                        <span>
                          <Phone size={14} aria-hidden="true" /> {r.phone}
                        </span>
                        <small>
                          {r.id} · {r.preferred}
                        </small>
                      </span>
                      <span className="preq-card__side">
                        <span>
                          <span className={`preq-status preq-status--${r.status}`}>
                            {statusLabel(r.status)}
                          </span>{" "}
                          {r.urgency === "Urgent" && <b className="preq-urgent">Urgent</b>}
                        </span>
                        <span>
                          <UserRound size={14} aria-hidden="true" /> {r.owner}
                        </span>
                        <span className={r.overdue ? "preq-urgent" : undefined}>
                          <CalendarDays size={14} aria-hidden="true" /> {r.sla}
                        </span>
                      </span>
                      <ChevronRight size={18} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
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
                          <button
                            type="button"
                            className="preq-link"
                            onClick={() => setOpenId(r.id)}
                          >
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
                        <td>{r.owner}</td>
                        <td className={r.overdue ? "preq-urgent" : undefined}>{r.sla}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {open && (
              <RequestDetail
                key={open.id}
                request={open}
                onUpdate={(next) =>
                  setRequests((all) => all.map((r) => (r.id === next.id ? next : r)))
                }
                onClose={() => setOpenId(null)}
              />
            )}
          </div>
        </main>
      </div>
      {creating && <CreateRequestDialog onCreate={create} onClose={() => setCreating(false)} />}
    </div>
  );
}

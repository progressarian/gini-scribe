import { useState } from "react";
import { CalendarCheck, Phone, X } from "lucide-react";
import Dropdown from "../../components/ui/Dropdown.jsx";
import RequestIcon from "./RequestIcon.jsx";
import { OWNERS, STATUSES } from "./sampleRequests.js";
import TextArea from "../../components/ui/TextArea.jsx";

const TABS = [
  ["details", "Request details"],
  ["activity", "Activity"],
  ["notes", "Notes"],
  ["documents", "Documents"],
];

function Fact({ label, children }) {
  return (
    <div className="preq-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export default function RequestDetail({ request, onUpdate, onClose }) {
  const [tab, setTab] = useState("details");
  const [note, setNote] = useState("");
  const [quote, setQuote] = useState("");
  const closed = request.status === "completed" || request.status === "cancelled";

  const log = (text, change = {}) =>
    onUpdate({
      ...request,
      ...change,
      audit: [{ at: "Just now", text }, ...request.audit],
    });
  const setStatus = (value) =>
    log(`Status changed to ${STATUSES.find((s) => s.value === value).label}`, { status: value });

  const saveNote = (e) => {
    e.preventDefault();
    if (!note.trim()) return;
    log("Note added", { notes: [note.trim(), ...request.notes] });
    setNote("");
  };

  const sendQuote = (e) => {
    e.preventDefault();
    if (!quote.trim()) return;
    log(`Quote of ₹${quote} sent`, { quote: `₹${quote}`, status: "awaiting_patient" });
    setQuote("");
  };

  return (
    <aside className="preq-detail" aria-label={`Request ${request.id}`}>
      <header className="preq-detail__head">
        <RequestIcon kind={request.kind} />
        <div className="preq-detail__title">
          <h2>{request.service}</h2>
          <p>Req ID: {request.id}</p>
          <span className={`preq-status preq-status--${request.status}`}>
            {STATUSES.find((s) => s.value === request.status).label}
          </span>
        </div>
        <button type="button" className="preq-close" onClick={onClose} aria-label="Close request">
          <X size={18} aria-hidden="true" />
        </button>
      </header>

      <div className="preq-tabs" role="tablist" aria-label="Request sections">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`preq-tab-${key}`}
            aria-selected={tab === key}
            aria-controls="preq-panel"
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      <div
        id="preq-panel"
        className="preq-panel"
        role="tabpanel"
        aria-labelledby={`preq-tab-${tab}`}
      >
        {tab === "details" && (
          <>
            <h3>Patient (My Gini)</h3>
            <dl>
              <Fact label="Name">{request.patient}</Fact>
              <Fact label="Age, sex">{request.about}</Fact>
              <Fact label="File no.">{request.fileNo}</Fact>
              <Fact label="Phone">{request.phone}</Fact>
              <Fact label="Consent">{request.consent}</Fact>
            </dl>
            <h3>Request information</h3>
            <dl>
              <Fact label="Service">{request.service}</Fact>
              <Fact label="Concern">{request.summary}</Fact>
              <Fact label="Requested on">{request.requestedOn}</Fact>
              <Fact label="Location">{request.facility}</Fact>
              <Fact label="Priority">{request.urgency}</Fact>
              <Fact label="Source">{request.source}</Fact>
              <Fact label="Preferred date">{request.preferred}</Fact>
              <Fact label="Provider">{request.provider}</Fact>
              <Fact label="Price">{request.quote || "Not quoted yet"}</Fact>
            </dl>
            <h3>Assignment and timeline</h3>
            <dl>
              <Fact label="Assigned to">{request.owner}</Fact>
              <Fact label="Respond by">
                <span className={request.overdue ? "preq-urgent" : undefined}>
                  {request.deadline} ({request.sla})
                </span>
              </Fact>
            </dl>
            {!closed && (
              <form className="preq-form" onSubmit={sendQuote}>
                <label htmlFor="preq-quote">Quote (₹)</label>
                <input
                  id="preq-quote"
                  inputMode="numeric"
                  value={quote}
                  onChange={(e) => setQuote(e.target.value.replace(/\D/g, ""))}
                />
                <button type="submit" className="preq-btn" disabled={!quote}>
                  Send quote
                </button>
              </form>
            )}
          </>
        )}
        {tab === "activity" && (
          <ol className="preq-audit">
            {request.audit.map((entry, i) => (
              <li key={i}>
                <span>{entry.text}</span>
                <time>{entry.at}</time>
              </li>
            ))}
          </ol>
        )}
        {tab === "notes" && (
          <>
            <form className="preq-form" onSubmit={saveNote}>
              <label htmlFor="preq-note">Add a note</label>
              <TextArea
                id="preq-note"
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <button type="submit" className="preq-btn" disabled={!note.trim()}>
                Save note
              </button>
            </form>
            {request.notes.map((text, i) => (
              <p key={i} className="preq-note">
                {text}
              </p>
            ))}
          </>
        )}
        {tab === "documents" &&
          (request.documents.length ? (
            <ul>
              {request.documents.map((doc) => (
                <li key={doc}>{doc}</li>
              ))}
            </ul>
          ) : (
            <p>No documents</p>
          ))}
      </div>

      <footer className="preq-actions">
        {!closed && (
          <div className="preq-buttons">
            <button
              type="button"
              className="preq-btn preq-btn--primary"
              onClick={() => log("Patient contacted")}
            >
              <Phone size={16} aria-hidden="true" /> Contact patient
            </button>
            <button
              type="button"
              className="preq-btn"
              disabled={request.status === "confirmed"}
              onClick={() => setStatus("confirmed")}
            >
              <CalendarCheck size={16} aria-hidden="true" /> Confirm booking
            </button>
          </div>
        )}
        <div className="preq-fields">
          <div className="preq-field">
            <span>Assigned to</span>
            <Dropdown
              value={request.owner}
              ariaLabel="Assigned to"
              options={OWNERS.map((o) => ({ value: o, label: o }))}
              onChange={(owner) =>
                log(`Assigned to ${owner}`, {
                  owner,
                  status: request.status === "new" ? "assigned" : request.status,
                })
              }
            />
          </div>
          <div className="preq-field">
            <span>Change status</span>
            <Dropdown
              value={request.status}
              ariaLabel="Change status"
              options={STATUSES}
              onChange={setStatus}
            />
          </div>
        </div>
        {!closed && (
          <div className="preq-buttons preq-buttons--three">
            <button
              type="button"
              className="preq-btn"
              onClick={() => log("New date requested", { status: "awaiting_provider" })}
            >
              Reschedule
            </button>
            <button
              type="button"
              className="preq-btn"
              onClick={() =>
                log("Escalated to clinical team", { owner: "Clinical team", urgency: "Urgent" })
              }
            >
              Escalate
            </button>
            <button type="button" className="preq-btn" onClick={() => setStatus("completed")}>
              Close
            </button>
          </div>
        )}
      </footer>
    </aside>
  );
}

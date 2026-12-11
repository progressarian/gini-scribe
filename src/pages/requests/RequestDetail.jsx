import { useState } from "react";
import { X } from "lucide-react";
import Dropdown from "../../components/ui/Dropdown.jsx";
import { OWNERS, STATUSES } from "./sampleRequests.js";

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
        <div>
          <h2>{request.service}</h2>
          <p>Request {request.id}</p>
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
            <h3>Patient</h3>
            <dl>
              <Fact label="Name">{request.patient}</Fact>
              <Fact label="File no.">{request.fileNo}</Fact>
              <Fact label="Phone">{request.phone}</Fact>
              <Fact label="Consent">{request.consent}</Fact>
            </dl>
            <h3>Request</h3>
            <dl>
              <Fact label="Summary">{request.summary}</Fact>
              <Fact label="Source">{request.source}</Fact>
              <Fact label="Preferred date">{request.preferred}</Fact>
              <Fact label="Provider">{request.provider}</Fact>
              <Fact label="Price">{request.quote || "Not quoted yet"}</Fact>
              <Fact label="Response time">{request.sla}</Fact>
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
              <textarea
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
        <div className="preq-field">
          <span>Assigned to</span>
          <Dropdown
            value={request.owner || ""}
            placeholder="Unassigned"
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
          <span>Status</span>
          <Dropdown
            value={request.status}
            ariaLabel="Status"
            options={STATUSES}
            onChange={setStatus}
          />
        </div>
        {!closed && (
          <div className="preq-buttons">
            <button type="button" className="preq-btn" onClick={() => log("Patient contacted")}>
              Contact patient
            </button>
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
              onClick={() => log("Escalated to clinical lead")}
            >
              Escalate
            </button>
            <button
              type="button"
              className="preq-btn preq-btn--primary"
              disabled={request.status === "confirmed"}
              onClick={() => setStatus("confirmed")}
            >
              Confirm
            </button>
          </div>
        )}
      </footer>
    </aside>
  );
}

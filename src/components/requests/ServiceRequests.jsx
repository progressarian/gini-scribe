import { useId, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "../../services/api";
import queryClient from "../../queries/client";
import { qk } from "../../queries/keys";
import { APPROVALS_WAITING_KEY } from "../../queries/hooks/useApprovals";
import { useGhmDoctors } from "../../queries/hooks/useGhm";
import { toast } from "../../stores/uiStore";
import ConfirmModal from "../ui/ConfirmModal";
import "../../pages/DoctorManagementPage.css";
import "./DateChangeRequests.css";

const longDate = (iso) =>
  iso
    ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "Not set";

const stamp = (ts) =>
  ts
    ? new Date(ts).toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Asia/Kolkata",
      })
    : "";

// "change" is an accepted booking the patient has asked to move: it needs a
// decision as much as a new request does, so it has its own filter.
const STATUSES = [
  { key: "pending", label: "New requests" },
  { key: "change", label: "Date change asked" },
  { key: "accepted", label: "Booked" },
  { key: "declined", label: "Declined" },
  { key: "cancelled", label: "Withdrawn" },
  { key: "all", label: "All" },
];

const VISIT_TYPES = ["Follow-Up", "New Patient", "Investigation", "OPD"];
const DEFAULT_TYPE = { doctor: "Follow-Up", test: "Investigation", therapy: "OPD" };

const statusLabel = (r) =>
  r.status === "accepted"
    ? r.new_date
      ? "Date change asked"
      : "Booked on /ghm"
    : r.status === "pending"
      ? "New request"
      : r.status === "declined"
        ? "Declined"
        : "Withdrawn by patient";

const statusTone = (r) =>
  r.status === "accepted" && !r.new_date
    ? "on"
    : r.status === "declined"
      ? "reject"
      : r.status === "cancelled"
        ? "muted"
        : "later";

const emptyBooking = (r) => ({
  doctor_name: "",
  time_slot: "",
  visit_type: DEFAULT_TYPE[r?.category] || "Follow-Up",
  note: "",
  allow_duplicate: false,
});

export default function ServiceRequests() {
  const formId = useId();
  const [status, setStatus] = useState("pending");
  const [service, setService] = useState("");
  const [q, setQ] = useState("");
  const [accepting, setAccepting] = useState(null);
  const [booking, setBooking] = useState(emptyBooking(null));
  const [acceptError, setAcceptError] = useState(null);
  const [declining, setDeclining] = useState(null);
  const [note, setNote] = useState("");
  const doctors = useGhmDoctors();

  const params = {
    ...(status !== "all" ? { status } : {}),
    ...(service ? { service } : {}),
    ...(q.trim().length >= 2 ? { q: q.trim() } : {}),
  };
  const list = useQuery({
    queryKey: qk.serviceRequests.list(params),
    queryFn: async () => (await api.get("/api/service-requests", { params })).data,
    refetchInterval: status === "pending" || status === "change" ? 60_000 : false,
    placeholderData: (prev) => prev,
  });
  const rows = list.data?.items ?? [];
  const services = list.data?.services ?? [];

  const done = (message) => {
    toast(message, "success");
    queryClient.invalidateQueries({ queryKey: qk.serviceRequests.all });
    queryClient.invalidateQueries({ queryKey: APPROVALS_WAITING_KEY });
  };
  const failed = (e) => {
    toast(e.response?.data?.error || "Could not save the decision. Try again.", "error");
    queryClient.invalidateQueries({ queryKey: qk.serviceRequests.all });
  };

  const openAccept = (r) => {
    setBooking(emptyBooking(r));
    setAcceptError(null);
    setAccepting(r);
  };

  const accept = useMutation({
    mutationFn: ({ r, body }) => api.post(`/api/service-requests/${r.id}/accept`, body),
    onSuccess: (_res, { r }) => {
      setAccepting(null);
      done(`${r.patient_name}: ${r.service_name} booked on /ghm for ${longDate(r.requested_date)}`);
    },
    onError: (e) => {
      setAcceptError({
        message: e.response?.data?.error || "Could not book it. Try again.",
        code: e.response?.data?.code || null,
      });
      queryClient.invalidateQueries({ queryKey: qk.serviceRequests.all });
    },
  });
  const decide = useMutation({
    mutationFn: ({ r, action, why }) =>
      api.post(`/api/service-requests/${r.id}/${action}`, why ? { note: why } : undefined),
    onSuccess: (_res, { r, action }) => {
      setDeclining(null);
      setNote("");
      done(
        action === "approve-change"
          ? `${r.patient_name}: /ghm booking moved to ${longDate(r.new_date)}`
          : action === "decline-change"
            ? `${r.patient_name} told the date stays ${longDate(r.requested_date)}`
            : `${r.patient_name} told the request can't be booked`,
      );
    },
    onError: failed,
  });
  const busy = accept.isPending || decide.isPending;

  const submitAccept = () => {
    const body = {
      visit_type: booking.visit_type,
      allow_duplicate: booking.allow_duplicate,
      ...(booking.doctor_name.trim() ? { doctor_name: booking.doctor_name.trim() } : {}),
      ...(booking.time_slot.trim() ? { time_slot: booking.time_slot.trim() } : {}),
      ...(booking.note.trim() ? { note: booking.note.trim() } : {}),
    };
    accept.mutate({ r: accepting, body });
  };

  const declineChange = declining?.status === "accepted";

  return (
    <div className="docmgmt docmgmt-embedded dcr">
      <div className="dcr-bar">
        <div className="docmgmt-filter docmgmt-viewfilter" role="group" aria-label="Status">
          {STATUSES.map((s) => (
            <button
              key={s.key}
              type="button"
              aria-pressed={status === s.key}
              onClick={() => setStatus(s.key)}
            >
              {s.label}
            </button>
          ))}
        </div>
        <label className="dcr-select">
          <span className="docmgmt-visually-hidden">Service</span>
          <select value={service} onChange={(e) => setService(e.target.value)}>
            <option value="">All services</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="docmgmt-search dcr-search">
          <span className="docmgmt-visually-hidden">Search patients</span>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name, file no or phone"
          />
        </label>
      </div>

      <div className="docmgmt-panel">
        <table className="docmgmt-list" aria-label="Booking requests from the app">
          <thead>
            <tr>
              <th scope="col">Patient</th>
              <th scope="col">Service</th>
              <th scope="col">Date asked for</th>
              <th scope="col">Requested on</th>
              <th scope="col">On /ghm</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {list.isLoading && (
              <tr>
                <td colSpan="6" className="docmgmt-empty">
                  Loading…
                </td>
              </tr>
            )}
            {list.isError && (
              <tr>
                <td colSpan="6" className="docmgmt-empty" role="alert">
                  Could not load the requests.{" "}
                  <button
                    type="button"
                    className="docmgmt-secondary docmgmt-small"
                    onClick={() => list.refetch()}
                  >
                    Try again
                  </button>
                </td>
              </tr>
            )}
            {list.isSuccess && rows.length === 0 && (
              <tr>
                <td colSpan="6" className="docmgmt-empty">
                  {status === "pending"
                    ? "Nothing waiting. Bookings patients ask for in the app appear here."
                    : "No requests match."}
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <strong>{r.patient_name || "—"}</strong>
                  <small>
                    {" "}
                    · {r.file_no || "No file no"}
                    {r.phone ? ` · ${r.phone}` : ""}
                  </small>
                </td>
                <td>
                  <span className={`dcr-type dcr-type--${r.category || "other"}`}>
                    {r.service_name}
                  </span>
                </td>
                <td>
                  <strong>{longDate(r.requested_date)}</strong>
                  <span className="dcr-app">From app</span>
                  {r.new_date && (
                    <span className="dcr-flag dcr-flag--pending">
                      Now asks for {longDate(r.new_date)} · {stamp(r.change_asked_at)}
                    </span>
                  )}
                </td>
                <td>{stamp(r.created_at)}</td>
                <td>
                  {r.appointment_id ? (
                    <>
                      {longDate(r.booked_date)}
                      <small>
                        {" "}
                        · {r.doctor_name || "Doctor not set"}
                        {r.time_slot ? ` · ${r.time_slot}` : " · No slot yet"}
                      </small>
                      {r.booking_status === "cancelled" && (
                        <small className="docmgmt-reasonline">Booking cancelled on /ghm</small>
                      )}
                    </>
                  ) : (
                    <small>Not booked</small>
                  )}
                </td>
                <td className="docmgmt-cell-action">
                  {r.status === "pending" ? (
                    <div className="docmgmt-rowactions">
                      <button
                        type="button"
                        className="docmgmt-primary docmgmt-small"
                        disabled={busy}
                        aria-label={`Accept and book ${r.patient_name}: ${r.service_name} on ${longDate(r.requested_date)}`}
                        onClick={() => openAccept(r)}
                      >
                        Accept &amp; book
                      </button>
                      <button
                        type="button"
                        className="docmgmt-del"
                        disabled={busy}
                        aria-label={`Decline ${r.patient_name}'s request`}
                        onClick={() => {
                          setNote("");
                          setDeclining(r);
                        }}
                      >
                        Decline
                      </button>
                    </div>
                  ) : r.status === "accepted" && r.new_date ? (
                    <div className="docmgmt-rowactions">
                      <button
                        type="button"
                        className="docmgmt-primary docmgmt-small"
                        disabled={busy}
                        aria-label={`Move ${r.patient_name}'s booking to ${longDate(r.new_date)}`}
                        title="Moves the booking on /ghm to the new day"
                        onClick={() => decide.mutate({ r, action: "approve-change" })}
                      >
                        {decide.isPending && decide.variables?.r.id === r.id
                          ? "Moving…"
                          : "Approve new date"}
                      </button>
                      <button
                        type="button"
                        className="docmgmt-del"
                        disabled={busy}
                        aria-label={`Keep ${r.patient_name}'s booking on ${longDate(r.requested_date)}`}
                        onClick={() => {
                          setNote("");
                          setDeclining(r);
                        }}
                      >
                        Keep date
                      </button>
                    </div>
                  ) : (
                    <>
                      <span className={`docmgmt-vstatus docmgmt-vstatus--${statusTone(r)}`}>
                        {statusLabel(r)}
                      </span>
                      <small>
                        {" "}
                        {r.decided_by ? `by ${r.decided_by} ` : ""}
                        {stamp(r.decided_at)}
                      </small>
                      {(r.review_note || r.change_note) && (
                        <small className="docmgmt-reasonline">
                          {r.change_note || r.review_note}
                        </small>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ConfirmModal
        open={!!accepting}
        variant="primary"
        title={accepting ? `Book ${accepting.service_name} for ${accepting.patient_name}` : ""}
        message={
          accepting && (
            <div className="docmgmt-confirmbody">
              <p>
                Books it on /ghm for <strong>{longDate(accepting.requested_date)}</strong>, the day
                the patient asked for. Fill in what you know; the rest can be settled when you call.
              </p>
              <label className="docmgmt-reason">
                Doctor (optional)
                <input
                  list={`${formId}-doctors`}
                  value={booking.doctor_name}
                  maxLength={120}
                  onChange={(e) => setBooking((b) => ({ ...b, doctor_name: e.target.value }))}
                  placeholder={`Leave empty to book as "${accepting.service_name}"`}
                />
                <datalist id={`${formId}-doctors`}>
                  {(doctors.data ?? []).map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </label>
              <label className="docmgmt-reason">
                Time slot (optional)
                <input
                  value={booking.time_slot}
                  maxLength={40}
                  onChange={(e) => setBooking((b) => ({ ...b, time_slot: e.target.value }))}
                  placeholder="e.g. 10 AM to 11 AM"
                />
              </label>
              <label className="docmgmt-reason">
                Visit type
                <select
                  value={booking.visit_type}
                  onChange={(e) => setBooking((b) => ({ ...b, visit_type: e.target.value }))}
                >
                  {VISIT_TYPES.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="docmgmt-reason">
                Note for /ghm (optional)
                <textarea
                  rows={2}
                  maxLength={300}
                  value={booking.note}
                  onChange={(e) => setBooking((b) => ({ ...b, note: e.target.value }))}
                  placeholder="e.g. Bring old reports"
                />
              </label>
              {acceptError && (
                <p className="docmgmt-reasonline" role="alert">
                  {acceptError.message}
                </p>
              )}
              {acceptError?.code === "duplicate_booking" && (
                <label className="dcr-check">
                  <input
                    type="checkbox"
                    checked={booking.allow_duplicate}
                    onChange={(e) =>
                      setBooking((b) => ({ ...b, allow_duplicate: e.target.checked }))
                    }
                  />
                  Book even if already booked that day
                </label>
              )}
            </div>
          )
        }
        confirmLabel="Accept & book"
        cancelLabel="Cancel"
        busy={accept.isPending}
        onConfirm={submitAccept}
        onCancel={() => !accept.isPending && setAccepting(null)}
      />

      <ConfirmModal
        open={!!declining}
        title={
          declining
            ? declineChange
              ? `Keep ${declining.patient_name}'s booking on ${longDate(declining.requested_date)}?`
              : `Decline ${declining.patient_name}'s request?`
            : ""
        }
        message={
          declining && (
            <div className="docmgmt-confirmbody">
              <p>
                {declineChange
                  ? `The booking stays on ${longDate(declining.requested_date)}. The patient asked for ${longDate(declining.new_date)} and will see your reason in the app.`
                  : `${declining.service_name} on ${longDate(declining.requested_date)} won't be booked. The patient will see your reason in the app.`}
              </p>
              <label className="docmgmt-reason">
                Reason for the patient (required)
                <textarea
                  rows={3}
                  maxLength={300}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. The doctor is away that week. Please call us to pick a date."
                />
              </label>
            </div>
          )
        }
        confirmLabel={declineChange ? "Keep date" : "Decline"}
        cancelLabel="Back"
        confirmDisabled={!note.trim()}
        busy={decide.isPending}
        onConfirm={() =>
          decide.mutate({
            r: declining,
            action: declineChange ? "decline-change" : "decline",
            why: note.trim(),
          })
        }
        onCancel={() => !decide.isPending && setDeclining(null)}
      />
    </div>
  );
}

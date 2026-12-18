import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "../../services/api";
import queryClient from "../../queries/client";
import { qk } from "../../queries/keys";
import { APPROVALS_WAITING_KEY } from "../../queries/hooks/useApprovals";
import { useGhmDoctors } from "../../queries/hooks/useGhm";
import { toast } from "../../stores/uiStore";
import ConfirmModal from "../ui/ConfirmModal";
import BookRequestForm from "./BookRequestForm";
import Dropdown from "../ui/Dropdown";
import SearchBox from "../ui/SearchBox";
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

const CATEGORIES = [
  { value: "", label: "All kinds" },
  { value: "doctor", label: "Doctors" },
  { value: "therapy", label: "Therapy & home care" },
];

const PLANS = [
  { value: "", label: "Any plan" },
  { value: "single", label: "One day" },
  { value: "package", label: "Package" },
];

// The server sorts, so the 300-row cap never hides the rows a sort should
// bring to the top. "" keeps its default: what needs an answer first.
const SORTABLE = {
  patient: { label: "Patient", first: "asc" },
  service: { label: "Service", first: "asc" },
  requested_date: { label: "Date asked for", first: "asc" },
  created_at: { label: "Requested on", first: "desc" },
  status: { label: "Status", first: "asc" },
};

function SortHeader({ column, sort, onSort }) {
  const { key, dir } = sort;
  const on = key === column;
  const next = on ? (dir === "asc" ? "desc" : "asc") : SORTABLE[column].first;
  return (
    <th scope="col" aria-sort={on ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        className="dcr-sort"
        onClick={() =>
          onSort(
            on && dir !== SORTABLE[column].first
              ? { key: "", dir: "asc" }
              : { key: column, dir: next },
          )
        }
      >
        {SORTABLE[column].label}
        <span aria-hidden="true">{on ? (dir === "asc" ? " ▲" : " ▼") : ""}</span>
      </button>
    </th>
  );
}

const optionLine = (r) =>
  [
    r.option_name,
    r.plan === "package" && r.end_date ? `Package to ${longDate(r.end_date)}` : null,
    r.quoted_price != null ? `₹${Number(r.quoted_price).toLocaleString("en-IN")}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

const VISIT_TYPES = ["Follow-Up", "New Patient", "Investigation", "OPD"];
const DEFAULT_TYPE = { doctor: "Follow-Up", test: "Investigation", therapy: "OPD" };

const statusLabel = (r, lab) =>
  r.status === "accepted"
    ? r.new_date
      ? "Date change asked"
      : lab
        ? "Accepted"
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

export default function ServiceRequests({ team = "desk" }) {
  const lab = team === "lab";
  const [status, setStatus] = useState("pending");
  const [service, setService] = useState("");
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [plan, setPlan] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sort, setSort] = useState({ key: "", dir: "asc" });
  const [accepting, setAccepting] = useState(null);
  const [booking, setBooking] = useState(emptyBooking(null));
  const [acceptError, setAcceptError] = useState(null);
  const [declining, setDeclining] = useState(null);
  const [note, setNote] = useState("");
  const doctors = useGhmDoctors({ enabled: !lab });

  const params = {
    ...(status !== "all" ? { status } : {}),
    ...(service ? { service } : {}),
    ...(q.trim().length >= 2 ? { q: q.trim() } : {}),
    ...(lab ? { team } : {}),
    ...(category ? { category } : {}),
    ...(plan ? { plan } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(sort.key ? { sort: sort.key, dir: sort.dir } : {}),
  };
  const filtered = Boolean(category || plan || from || to || service || q.trim());
  const columns = lab ? 5 : 6;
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
      done(
        lab
          ? `${r.patient_name}: ${r.service_name} accepted for ${longDate(r.requested_date)}`
          : `${r.patient_name}: ${r.service_name} booked on /ghm for ${longDate(r.requested_date)}`,
      );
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
          ? `${r.patient_name}: ${lab ? "date" : "/ghm booking"} moved to ${longDate(r.new_date)}`
          : action === "decline-change"
            ? `${r.patient_name} told the date stays ${longDate(r.requested_date)}`
            : `${r.patient_name} told the request can't be booked`,
      );
    },
    onError: failed,
  });
  const busy = accept.isPending || decide.isPending;

  const submitAccept = () => {
    if (lab) {
      accept.mutate({
        r: accepting,
        body: booking.note.trim() ? { note: booking.note.trim() } : {},
      });
      return;
    }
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
        <Dropdown
          className="dcr-service"
          ariaLabel="Service"
          value={service}
          options={[
            { value: "", label: "All services" },
            ...services.map((sv) => ({ value: String(sv.id), label: sv.name })),
          ]}
          onChange={setService}
        />
        {!lab && (
          <Dropdown
            className="dcr-service"
            ariaLabel="Kind of service"
            value={category}
            options={CATEGORIES}
            onChange={setCategory}
          />
        )}
        <Dropdown
          className="dcr-service"
          ariaLabel="Plan"
          value={plan}
          options={PLANS}
          onChange={setPlan}
        />
        <div className="dcr-dates" role="group" aria-label="Date asked for">
          <label>
            From
            <input
              type="date"
              value={from}
              max={to || undefined}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label>
            To
            <input
              type="date"
              value={to}
              min={from || undefined}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
        </div>
        {filtered && (
          <button
            type="button"
            className="docmgmt-secondary docmgmt-small"
            onClick={() => {
              setService("");
              setCategory("");
              setPlan("");
              setFrom("");
              setTo("");
              setQ("");
            }}
          >
            Clear filters
          </button>
        )}
        <div className="dcr-search">
          <SearchBox
            alwaysOpen
            value={q}
            onChange={setQ}
            label="Search patients"
            placeholder="Search name, file no or phone"
          />
        </div>
      </div>

      <div className="docmgmt-panel">
        <table className="docmgmt-list" aria-label="Booking requests from the app">
          <thead>
            <tr>
              <SortHeader column="patient" sort={sort} onSort={setSort} />
              <SortHeader column="service" sort={sort} onSort={setSort} />
              <SortHeader column="requested_date" sort={sort} onSort={setSort} />
              <SortHeader column="created_at" sort={sort} onSort={setSort} />
              {!lab && <th scope="col">On /ghm</th>}
              <SortHeader column="status" sort={sort} onSort={setSort} />
            </tr>
          </thead>
          <tbody>
            {list.isLoading && (
              <tr>
                <td colSpan={columns} className="docmgmt-empty">
                  Loading…
                </td>
              </tr>
            )}
            {list.isError && (
              <tr>
                <td colSpan={columns} className="docmgmt-empty" role="alert">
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
                <td colSpan={columns} className="docmgmt-empty">
                  {filtered
                    ? "No requests match these filters."
                    : status === "pending"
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
                  {optionLine(r) && <small className="dcr-option">{optionLine(r)}</small>}
                </td>
                <td>
                  <strong>{longDate(r.requested_date)}</strong>
                  <span className="dcr-app">From app</span>
                  {r.plan === "package" && r.end_date && (
                    <small className="dcr-option">to {longDate(r.end_date)}</small>
                  )}
                  {r.new_date && (
                    <span className="dcr-flag dcr-flag--pending">
                      Now asks for {longDate(r.new_date)} · {stamp(r.change_asked_at)}
                    </span>
                  )}
                </td>
                <td>{stamp(r.created_at)}</td>
                {!lab && (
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
                )}
                <td className="docmgmt-cell-action">
                  {r.status === "pending" ? (
                    <div className="docmgmt-rowactions">
                      <button
                        type="button"
                        className="docmgmt-primary docmgmt-small"
                        disabled={busy}
                        aria-label={`${lab ? "Accept" : "Accept and book"} ${r.patient_name}: ${r.service_name} on ${longDate(r.requested_date)}`}
                        onClick={() => openAccept(r)}
                      >
                        {lab ? "Accept" : "Accept & book"}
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
                        title={
                          lab
                            ? "Moves the request to the new day"
                            : "Moves the booking on /ghm to the new day"
                        }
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
                        {statusLabel(r, lab)}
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
        title={
          accepting
            ? `${lab ? "Accept" : "Book"} ${accepting.service_name} for ${accepting.patient_name}`
            : ""
        }
        width={560}
        message={
          accepting && (
            <BookRequestForm
              lab={lab}
              request={accepting}
              booking={booking}
              onChange={setBooking}
              doctors={doctors.data ?? []}
              visitTypes={VISIT_TYPES}
              longDate={longDate}
              error={acceptError}
            />
          )
        }
        confirmLabel={lab ? "Accept" : "Accept & book"}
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

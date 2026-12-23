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
import RequestToolbar from "./RequestToolbar";
import { BOOKING_MONTH_KEY } from "../../queries/hooks/useBookingMonth";
import { ServicePrice } from "./RequestPrice";
import { PatientCell, TableState } from "./RequestRows";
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
  { value: "pending", label: "New requests" },
  { value: "offered", label: "Waiting for patient" },
  { value: "change", label: "Date change asked" },
  { value: "accepted", label: "Booked" },
  { value: "declined", label: "Declined" },
  { value: "cancelled", label: "Withdrawn" },
  { value: "all", label: "All" },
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
  quoted_price: { label: "Price offered", first: "desc" },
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

const FILTERS = { status: "pending", service: "", category: "", plan: "", from: "", to: "" };

const VISIT_TYPES = ["Follow-Up", "New Patient", "Investigation", "OPD"];
const DEFAULT_TYPE = { doctor: "Follow-Up", test: "Investigation", therapy: "OPD" };

const MAX_DAYS_AHEAD = 90;
const dayAhead = (n) =>
  new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

const offerText = (o) =>
  [longDate(o.date), o.doctor_name, o.time_slot || "No slot yet"].filter(Boolean).join(" · ");

const OFFER_ENDED = {
  slot_taken: "Slot filled before the patient accepted. Offer another.",
  expired: "The patient did not answer in time. Offer another.",
  not_booked: "The patient accepted, but it could not be booked.",
};

const OFFER_NOTICE = {
  phone: ["was sent to their phone. It is booked when they accept.", "success"],
  chat: ["is in their app and chat, but their phone may not have been alerted.", "warn"],
  refused: ["is in the app, but this patient does not take messages. Call them.", "warn"],
  none: ["is in the app, but their phone was not alerted. Call the patient.", "warn"],
};

const isWaiting = (r) => r.offer?.status === "waiting";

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

// A doctor request names the doctor the patient picked in the app as its option
// ("Diabetes · Dr. Beant Kaur"). When that doctor is on the /ghm list the slot
// form starts on them; staff can still choose another. Names are compared
// without the "Dr." prefix, dots and case, since the two lists are typed apart.
const plainName = (name) =>
  String(name || "")
    .toLowerCase()
    .replace(/^\s*dr\.?\s*/, "")
    .replace(/[^a-z]/g, "");
const askedDoctor = (r, doctors) => {
  if (r?.category !== "doctor" || !r.option_name) return "";
  const asked = plainName(r.option_name.split(" · ").pop());
  return (asked && doctors.find((d) => plainName(d) === asked)) || "";
};

const bookingFor = (r, doctors = []) => ({
  doctor_name: r?.offer?.doctor_name || askedDoctor(r, doctors),
  date: (isWaiting(r || {}) ? r.offer.date : r?.requested_date) || "",
  time_slot: isWaiting(r || {}) ? r.offer.time_slot || "" : "",
  visit_type: r?.offer?.visit_type || DEFAULT_TYPE[r?.category] || "Follow-Up",
  note: r?.offer?.note || "",
  allow_duplicate: false,
});

export default function ServiceRequests({ team = "desk" }) {
  const lab = team === "lab";
  const [filters, setFilters] = useState(FILTERS);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState({ key: "", dir: "asc" });
  const [accepting, setAccepting] = useState(null);
  const [booking, setBooking] = useState(bookingFor(null));
  const [acceptError, setAcceptError] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [declining, setDeclining] = useState(null);
  const [note, setNote] = useState("");
  const doctors = useGhmDoctors({ enabled: !lab });

  const { status } = filters;
  const params = {
    ...Object.fromEntries(
      Object.entries(filters).filter(
        ([key, value]) => value && !(key === "status" && value === "all"),
      ),
    ),
    ...(q.trim().length >= 2 ? { q: q.trim() } : {}),
    ...(lab ? { team } : {}),
    ...(sort.key ? { sort: sort.key, dir: sort.dir } : {}),
  };
  const filtered = Boolean(
    q.trim() || Object.entries(filters).some(([key, value]) => key !== "status" && value),
  );
  const columns = lab ? 6 : 7;
  const list = useQuery({
    queryKey: qk.serviceRequests.list(params),
    queryFn: async () => (await api.get("/api/service-requests", { params })).data,
    refetchInterval: ["pending", "offered", "change"].includes(status) ? 60_000 : false,
    placeholderData: (prev) => prev,
  });
  const rows = list.data?.items ?? [];
  const services = list.data?.services ?? [];
  const fields = [
    { key: "status", label: "Status", options: STATUSES },
    {
      key: "service",
      label: "Service",
      options: [
        { value: "", label: "All services" },
        ...services.map((sv) => ({ value: String(sv.id), label: sv.name })),
      ],
    },
    ...(lab ? [] : [{ key: "category", label: "Kind of service", options: CATEGORIES }]),
    { key: "plan", label: "Plan", options: PLANS },
    { label: "Date asked for", range: ["from", "to"] },
  ];

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: qk.serviceRequests.all });
    queryClient.invalidateQueries({ queryKey: APPROVALS_WAITING_KEY });
    queryClient.invalidateQueries({ queryKey: BOOKING_MONTH_KEY });
  };
  const done = (message, tone = "success") => {
    toast(message, tone);
    refresh();
  };
  const failed = (e) => {
    toast(e.response?.data?.error || "Could not save the decision. Try again.", "error");
    queryClient.invalidateQueries({ queryKey: qk.serviceRequests.all });
  };

  const openAccept = (r) => {
    setBooking(bookingFor(r, doctors.data ?? []));
    setAcceptError(null);
    setAccepting(r);
  };

  const showDialogError = (e) => {
    setAcceptError({
      message: e.response?.data?.error || "Could not save it. Try again.",
      code: e.response?.data?.code || null,
    });
    refresh();
  };

  const accept = useMutation({
    mutationFn: ({ r, body }) => api.post(`/api/service-requests/${r.id}/accept`, body),
    onSuccess: (_res, { r, body }) => {
      setAccepting(null);
      done(
        lab
          ? `${r.patient_name}: ${r.service_name} accepted for ${longDate(r.requested_date)}`
          : `${r.patient_name}: ${r.service_name} booked on /ghm for ${longDate(body.date)}`,
      );
    },
    onError: showDialogError,
  });
  const offer = useMutation({
    mutationFn: async ({ r, body }) =>
      (await api.post(`/api/service-requests/${r.id}/offer`, body)).data,
    onSuccess: (data, { r, body }) => {
      setAccepting(null);
      const what = `${r.patient_name}: ${longDate(body.date)}${body.time_slot ? `, ${body.time_slot}` : ""}`;
      const [result, tone] = OFFER_NOTICE[data.notice] || OFFER_NOTICE.none;
      done(`${what} ${result}`, tone);
    },
    onError: showDialogError,
  });
  const cancelOffer = useMutation({
    mutationFn: (r) => api.post(`/api/service-requests/${r.id}/offer/cancel`),
    onSuccess: (_res, r) => {
      setCancelling(null);
      done(`Offer to ${r.patient_name} cancelled`);
    },
    onError: (e) => {
      setCancelling(null);
      failed(e);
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
  const saving = accept.isPending || offer.isPending;
  const busy = saving || decide.isPending || cancelOffer.isPending;

  const needsSlot = accepting?.category === "doctor";
  const placed = !!booking.date && (!needsSlot || !!(booking.doctor_name && booking.time_slot));
  const dayPassed = !!booking.date && booking.date < dayAhead(0);
  const canSend = placed && booking.date > dayAhead(0);
  const dialogHint = () => {
    if (lab || !accepting) return null;
    if (dayPassed) return "The day the patient asked for has passed. Choose another date.";
    if (!placed)
      return needsSlot
        ? "Choose a doctor, date and time slot to send it to the patient."
        : "Choose a date to send it to the patient.";
    if (!canSend)
      return "For today, call the patient and use Book now. Offers start from tomorrow.";
    return `The patient will see: ${offerText(booking)}`;
  };

  const bookingBody = () => ({
    date: booking.date,
    visit_type: booking.visit_type,
    allow_duplicate: booking.allow_duplicate,
    ...(booking.doctor_name.trim() ? { doctor_name: booking.doctor_name.trim() } : {}),
    ...(booking.time_slot.trim() ? { time_slot: booking.time_slot.trim() } : {}),
    ...(booking.note.trim() ? { note: booking.note.trim() } : {}),
  });
  const bookNow = () => accept.mutate({ r: accepting, body: bookingBody() });

  const submitAccept = () => {
    if (lab) {
      accept.mutate({
        r: accepting,
        body: booking.note.trim() ? { note: booking.note.trim() } : {},
      });
      return;
    }
    offer.mutate({ r: accepting, body: bookingBody() });
  };

  const declineChange = declining?.status === "accepted";

  return (
    <div className="docmgmt docmgmt-embedded dcr">
      <RequestToolbar
        fields={fields}
        values={filters}
        defaults={FILTERS}
        onChange={setFilters}
        q={q}
        onSearch={setQ}
        count={list.data ? rows.length : null}
      />

      <div className="docmgmt-panel">
        <table className="docmgmt-list" aria-label="Booking requests from the app">
          <thead>
            <tr>
              <SortHeader column="patient" sort={sort} onSort={setSort} />
              <SortHeader column="service" sort={sort} onSort={setSort} />
              <SortHeader column="quoted_price" sort={sort} onSort={setSort} />
              <SortHeader column="requested_date" sort={sort} onSort={setSort} />
              <SortHeader column="created_at" sort={sort} onSort={setSort} />
              {!lab && <th scope="col">On /ghm</th>}
              <SortHeader column="status" sort={sort} onSort={setSort} />
            </tr>
          </thead>
          <tbody>
            <TableState
              list={list}
              columns={columns}
              empty={
                filtered
                  ? "No requests match these filters."
                  : status === "pending"
                    ? "Nothing waiting. Bookings patients ask for in the app appear here."
                    : "No requests match."
              }
            />
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <PatientCell request={r} />
                </td>
                <td>
                  {r.option_name && <strong className="dcr-what">{r.option_name}</strong>}
                  <span className={`dcr-type dcr-type--${r.category || "other"}`}>
                    {r.service_name}
                  </span>
                </td>
                <td className="dcr-money">
                  <ServicePrice request={r} />
                </td>
                <td>
                  <strong>{longDate(r.requested_date)}</strong>
                  {r.plan === "package" && r.end_date && (
                    <small className="dcr-sub">Package to {longDate(r.end_date)}</small>
                  )}
                  {r.new_date && (
                    <span className="dcr-flag dcr-flag--pending">
                      Now asks for {longDate(r.new_date)} · {stamp(r.change_asked_at)}
                    </span>
                  )}
                </td>
                <td className="dcr-when">{stamp(r.created_at)}</td>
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
                    ) : isWaiting(r) ? (
                      <>
                        <span className="dcr-flag dcr-flag--pending">Waiting for patient</span>
                        <small className="dcr-sub">{offerText(r.offer)}</small>
                        <small className="dcr-sub">
                          Sent {stamp(r.offer.offered_at)}
                          {r.offer.offered_by ? ` by ${r.offer.offered_by}` : ""}
                        </small>
                      </>
                    ) : OFFER_ENDED[r.offer?.status] ? (
                      <>
                        <span className="dcr-flag dcr-flag--pending">
                          {OFFER_ENDED[r.offer.status]}
                        </span>
                        <small className="dcr-sub">{offerText(r.offer)}</small>
                        {r.offer.status === "not_booked" && r.offer.fail_reason && (
                          <small className="docmgmt-reasonline">{r.offer.fail_reason}</small>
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
                        aria-label={`${lab ? "Accept" : isWaiting(r) ? "Change offer for" : "Offer a slot to"} ${r.patient_name}: ${r.service_name} on ${longDate(r.requested_date)}`}
                        onClick={() => openAccept(r)}
                      >
                        {lab ? "Accept" : isWaiting(r) ? "Change offer" : "Offer slot"}
                      </button>
                      {isWaiting(r) && (
                        <button
                          type="button"
                          className="docmgmt-secondary docmgmt-small"
                          disabled={busy}
                          aria-label={`Cancel the offer to ${r.patient_name}`}
                          onClick={() => setCancelling(r)}
                        >
                          Cancel offer
                        </button>
                      )}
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
        variant="brand"
        title={
          accepting
            ? lab
              ? `Accept ${accepting.service_name} for ${accepting.patient_name}`
              : `Offer a slot to ${accepting.patient_name} for ${accepting.option_name || accepting.service_name}`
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
              today={dayAhead(0)}
              lastDate={dayAhead(MAX_DAYS_AHEAD)}
              hint={dialogHint()}
              error={acceptError}
            />
          )
        }
        confirmLabel={
          lab
            ? accept.isPending
              ? "Accepting…"
              : "Accept"
            : offer.isPending
              ? "Sending…"
              : "Send to patient"
        }
        confirmDisabled={!lab && !canSend}
        secondaryLabel={accept.isPending ? "Booking…" : "Patient agreed on call – book now"}
        secondaryDisabled={!booking.date || dayPassed}
        onSecondary={lab ? undefined : bookNow}
        cancelLabel="Cancel"
        busy={saving}
        onConfirm={submitAccept}
        onCancel={() => !saving && setAccepting(null)}
      />

      <ConfirmModal
        open={!!cancelling}
        title={cancelling ? `Cancel the offer to ${cancelling.patient_name}?` : ""}
        message={
          cancelling &&
          `${offerText(cancelling.offer)}. The patient can no longer accept it, and the request goes back to New requests.`
        }
        confirmLabel="Cancel offer"
        cancelLabel="Back"
        busy={cancelOffer.isPending}
        onConfirm={() => cancelOffer.mutate(cancelling)}
        onCancel={() => !cancelOffer.isPending && setCancelling(null)}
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

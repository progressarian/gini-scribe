import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "../../services/api";
import queryClient from "../../queries/client";
import { qk } from "../../queries/keys";
import { toast } from "../../stores/uiStore";
import ConfirmModal from "../ui/ConfirmModal";
import Dropdown from "../ui/Dropdown";
import SearchBox from "../ui/SearchBox";
import DatePicker from "../DatePicker.jsx";
import "../../pages/DoctorManagementPage.css";
import "./DateChangeRequests.css";

const istToday = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);

const longDate = (iso) =>
  iso
    ? new Date(`${String(iso).slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "Not chosen";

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

const rupees = (n) => (Number.isFinite(n) ? `₹${Math.round(n).toLocaleString("en-IN")}` : null);

const STATUSES = [
  { key: "pending", label: "New requests" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Not possible" },
  { key: "all", label: "All" },
];

const COLLECTIONS = [
  { value: "", label: "All collections" },
  { value: "home", label: "Home collection" },
  { value: "hospital", label: "At the hospital" },
  { value: "ghm", label: "Linked to a /ghm visit" },
];

const addressOf = (r) =>
  [r.address_house, r.address_street, r.address_landmark, r.address_pincode]
    .filter(Boolean)
    .join(", ");

const homePlanLink = (date) => `?view=home${date ? `&date=${date}` : ""}`;

// Lab tests patients book in the app. Approving a home collection puts the
// patient on the Home view for the chosen day (booked on /ghm by the server);
// hospital ones are approved as they stand.
export default function LabAppRequests() {
  const [status, setStatus] = useState("pending");
  const [collection, setCollection] = useState("");
  const [q, setQ] = useState("");
  const [approving, setApproving] = useState(null);
  const [form, setForm] = useState({ date: "", note: "", allow_duplicate: false });
  const [approveError, setApproveError] = useState(null);
  const [rejecting, setRejecting] = useState(null);
  const [reason, setReason] = useState("");

  const params = {
    ...(status !== "all" ? { status } : {}),
    ...(collection ? { collection } : {}),
    ...(q.trim().length >= 2 ? { q: q.trim() } : {}),
  };
  const list = useQuery({
    queryKey: qk.labAppRequests.list(params),
    queryFn: async () => (await api.get("/api/lab-app-requests", { params })).data,
    refetchInterval: status === "pending" ? 60_000 : false,
    placeholderData: (prev) => prev,
  });
  const rows = list.data?.items ?? [];

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: qk.labAppRequests.all });
    queryClient.invalidateQueries({ queryKey: ["labRequests"] });
  };

  const openApprove = (r) => {
    setForm({ date: r.preferred_day || "", note: "", allow_duplicate: false });
    setApproveError(null);
    setApproving(r);
  };

  const approve = useMutation({
    mutationFn: ({ r, body }) => api.post(`/api/lab-app-requests/${r.id}/approve`, body),
    onSuccess: (res, { r }) => {
      setApproving(null);
      refresh();
      toast(
        r.collection_type === "home"
          ? `${r.patient_name}: added to Home collection for ${longDate(res.data.date)}`
          : `${r.patient_name}: lab tests approved`,
        "success",
      );
    },
    onError: (e) => {
      setApproveError({
        message: e.response?.data?.error || "Could not approve it. Try again.",
        code: e.response?.data?.code || null,
      });
      refresh();
    },
  });
  const reject = useMutation({
    mutationFn: ({ r, note }) => api.post(`/api/lab-app-requests/${r.id}/reject`, { note }),
    onSuccess: (_res, { r }) => {
      setRejecting(null);
      setReason("");
      refresh();
      toast(`${r.patient_name} told the tests can't be booked`, "success");
    },
    onError: (e) => {
      toast(e.response?.data?.error || "Could not save the decision. Try again.", "error");
      refresh();
    },
  });
  const busy = approve.isPending || reject.isPending;
  const home = approving?.collection_type === "home";

  const submitApprove = () =>
    approve.mutate({
      r: approving,
      body: {
        ...(form.date ? { date: form.date } : {}),
        ...(form.note.trim() ? { note: form.note.trim() } : {}),
        ...(form.allow_duplicate ? { allow_duplicate: true } : {}),
      },
    });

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
          ariaLabel="Collection"
          value={collection}
          options={COLLECTIONS}
          onChange={setCollection}
        />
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
        <table className="docmgmt-list" aria-label="Lab tests booked in the app">
          <thead>
            <tr>
              <th scope="col">Patient</th>
              <th scope="col">Tests</th>
              <th scope="col">Collection</th>
              <th scope="col">Day asked for</th>
              <th scope="col">Requested on</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {list.isLoading && (
              <tr>
                <td colSpan={6} className="docmgmt-empty">
                  Loading…
                </td>
              </tr>
            )}
            {list.isError && (
              <tr>
                <td colSpan={6} className="docmgmt-empty" role="alert">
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
                <td colSpan={6} className="docmgmt-empty">
                  {status === "pending"
                    ? "Nothing waiting. Lab tests patients book in the app appear here."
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
                  {(r.test_names || []).join(", ")}
                  {rupees(r.est_total) && <small> · about {rupees(r.est_total)}</small>}
                </td>
                <td>
                  <span className={`dcr-type dcr-type--${r.collection_type}`}>
                    {r.collection_type === "home" ? "Home collection" : "At the hospital"}
                  </span>
                  {r.collection_type === "home" && addressOf(r) && <small> {addressOf(r)}</small>}
                </td>
                <td>
                  <strong>{longDate(r.preferred_day)}</strong>
                  <span className="dcr-app">From app</span>
                  {r.visit_day && (
                    <small className="docmgmt-reasonline">
                      For the /ghm visit on {longDate(r.visit_day)}
                      {r.visit_doctor ? ` with ${r.visit_doctor}` : ""}
                    </small>
                  )}
                </td>
                <td>{stamp(r.created_at)}</td>
                <td className="docmgmt-cell-action">
                  {r.status === "pending" ? (
                    <div className="docmgmt-rowactions">
                      <button
                        type="button"
                        className="docmgmt-primary docmgmt-small"
                        disabled={busy}
                        aria-label={`Approve ${r.patient_name}'s lab tests`}
                        onClick={() => openApprove(r)}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        className="docmgmt-del"
                        disabled={busy}
                        aria-label={`Reject ${r.patient_name}'s lab tests`}
                        onClick={() => {
                          setReason("");
                          setRejecting(r);
                        }}
                      >
                        Reject
                      </button>
                    </div>
                  ) : (
                    <>
                      <span
                        className={`docmgmt-vstatus docmgmt-vstatus--${r.status === "approved" ? "on" : "reject"}`}
                      >
                        {r.status === "approved" ? "Approved" : "Not possible"}
                      </span>
                      <small>
                        {" "}
                        {r.reviewed_by ? `by ${r.reviewed_by} ` : ""}
                        {stamp(r.reviewed_at)}
                      </small>
                      {r.status === "approved" && r.visit_home && (
                        <small className="docmgmt-reasonline">
                          <Link to={homePlanLink(r.home_day)}>
                            On Home collection · {longDate(r.home_day)} →
                          </Link>
                        </small>
                      )}
                      {r.review_note && (
                        <small className="docmgmt-reasonline">{r.review_note}</small>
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
        open={!!approving}
        variant="primary"
        width={520}
        title={approving ? `Approve lab tests for ${approving.patient_name}` : ""}
        message={
          approving && (
            <div className="docmgmt-confirmbody">
              <p>
                {(approving.test_names || []).join(", ")}
                {home
                  ? `. Home collection at ${addressOf(approving) || "the patient's address"}.`
                  : ". Sample at the hospital."}
              </p>
              <div className="docmgmt-reason">
                <span>{home ? "Collection day (required)" : "Collection day"}</span>
                <DatePicker
                  value={form.date}
                  minDate={istToday()}
                  placeholder="Not chosen"
                  ariaLabel="Collection day"
                  onChange={(value) => setForm((f) => ({ ...f, date: value || "" }))}
                />
              </div>
              {approving.preferred_day && form.date !== approving.preferred_day && (
                <p className="dcr-flag dcr-flag--pending">
                  The patient asked for {longDate(approving.preferred_day)}. Tell them about the new
                  day on the call.
                </p>
              )}
              {home && (
                <p>
                  Approving adds the patient to Home collection for this day
                  {approving.visit_day && approving.visit_day >= istToday()
                    ? `, on their /ghm visit of ${longDate(approving.visit_day)}.`
                    : ", with an Investigation booking on /ghm."}
                </p>
              )}
              <label className="docmgmt-reason">
                Note for the patient (optional)
                <textarea
                  rows={2}
                  maxLength={300}
                  value={form.note}
                  onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
                  placeholder="e.g. Please come fasting."
                />
              </label>
              {approveError && (
                <p className="docmgmt-reasonline" role="alert">
                  {approveError.message}
                </p>
              )}
              {approveError?.code === "duplicate_booking" && (
                <label className="dcr-check">
                  <input
                    type="checkbox"
                    checked={form.allow_duplicate}
                    onChange={(e) => setForm((f) => ({ ...f, allow_duplicate: e.target.checked }))}
                  />
                  Book even if already booked
                </label>
              )}
            </div>
          )
        }
        confirmLabel={home ? "Approve & add to Home" : "Approve"}
        cancelLabel="Cancel"
        confirmDisabled={home && !form.date}
        busy={approve.isPending}
        onConfirm={submitApprove}
        onCancel={() => !approve.isPending && setApproving(null)}
      />

      <ConfirmModal
        open={!!rejecting}
        title={rejecting ? `Reject ${rejecting.patient_name}'s lab tests?` : ""}
        message={
          rejecting && (
            <div className="docmgmt-confirmbody">
              <p>The patient will see your reason in the app.</p>
              <label className="docmgmt-reason">
                Reason for the patient (required)
                <textarea
                  rows={3}
                  maxLength={300}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Home collection is not available in your area. Please visit the hospital."
                />
              </label>
            </div>
          )
        }
        confirmLabel="Reject"
        cancelLabel="Back"
        confirmDisabled={!reason.trim()}
        busy={reject.isPending}
        onConfirm={() => reject.mutate({ r: rejecting, note: reason.trim() })}
        onCancel={() => !reject.isPending && setRejecting(null)}
      />
    </div>
  );
}

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "../../services/api";
import queryClient from "../../queries/client";
import { qk } from "../../queries/keys";
import { APPROVALS_WAITING_KEY } from "../../queries/hooks/useApprovals";
import { toast } from "../../stores/uiStore";
import ConfirmModal from "../ui/ConfirmModal";
import RequestToolbar from "./RequestToolbar";
import HomeCollectionDayNotice from "../giniflow/HomeCollectionDayNotice.jsx";
import {
  HOME_COLLECTION_LOAD_KEY,
  useHomeCollectionDay,
} from "../../queries/hooks/useHomeCollectionLoad";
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

// One filter per place the date lives: /ghm for visits, the lab's home plan
// and the doctor's "Lab tests at Gini" date for hospital draws.
const TYPES = [
  { key: "all", label: "All" },
  { key: "visit", label: "Visit date (GHM)", kind: "visit" },
  { key: "home", label: "Home collection", kind: "lab", collection: "home" },
  { key: "hospital", label: "Lab at hospital", kind: "lab", collection: "hospital" },
];

const STATUSES = [
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Not approved" },
  { value: "cancelled", label: "Withdrawn" },
  { value: "all", label: "All" },
];

const FILTERS = { status: "pending", type: "all" };

const WHAT = {
  visit: "Visit",
  home: "Home collection",
  hospital: "Lab at hospital",
};

const whatOf = (r) => WHAT[r.kind === "visit" ? "visit" : r.collection] || r.kind;

const whereMoves = (r) =>
  r.kind === "visit"
    ? "Moves the preferred date on /ghm."
    : r.collection === "home"
      ? "Moves the collection date on the lab's home plan."
      : "Moves the doctor's “Lab tests at Gini” date.";

export default function DateChangeRequests({ only = null }) {
  const [filters, setFilters] = useState(FILTERS);
  const { status, type } = filters;
  const [q, setQ] = useState("");
  const [rejecting, setRejecting] = useState(null);
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(null);
  const homeDay = useHomeCollectionDay({
    date: confirming?.requested_date,
    patientId: confirming?.patient_id,
    enabled: !!confirming,
  });

  const chosen = TYPES.find((t) => t.key === type) ?? TYPES[0];
  const params = {
    ...(only ? { kind: only } : chosen.kind ? { kind: chosen.kind } : {}),
    ...(chosen.collection ? { collection: chosen.collection } : {}),
    ...(status !== "all" ? { status } : {}),
    ...(q.trim().length >= 2 ? { q: q.trim() } : {}),
  };
  const list = useQuery({
    queryKey: qk.dateRequests.list(params),
    queryFn: async () => (await api.get("/api/date-requests", { params })).data,
    refetchInterval: status === "pending" ? 60_000 : false,
    placeholderData: (prev) => prev,
  });

  const allowed = list.data?.kinds ?? [];
  const types = TYPES.filter(
    (t) => !t.kind || (allowed.includes(t.kind) && (!only || t.kind === only)),
  );
  const rows = list.data?.items ?? [];
  const fields = [
    { key: "status", label: "Status", options: STATUSES },
    ...(types.length > 2
      ? [
          {
            key: "type",
            label: "Type",
            options: types.map((t) => ({
              value: t.key,
              label: t.key === "all" ? "All types" : t.label,
            })),
          },
        ]
      : []),
  ];

  const done = (message) => {
    toast(message, "success");
    queryClient.invalidateQueries({ queryKey: HOME_COLLECTION_LOAD_KEY });
    queryClient.invalidateQueries({ queryKey: qk.dateRequests.all });
    queryClient.invalidateQueries({ queryKey: APPROVALS_WAITING_KEY });
  };
  const failed = (e) => {
    toast(e.response?.data?.error || "Could not save the decision. Try again.", "error");
    queryClient.invalidateQueries({ queryKey: HOME_COLLECTION_LOAD_KEY });
    queryClient.invalidateQueries({ queryKey: qk.dateRequests.all });
  };

  const approve = useMutation({
    mutationFn: (r) => api.post(`/api/date-requests/${r.id}/approve`),
    onSuccess: (_res, r) => {
      setConfirming(null);
      done(`${r.patient_name}: ${whatOf(r).toLowerCase()} moved to ${longDate(r.requested_date)}`);
    },
    onError: failed,
  });
  const reject = useMutation({
    mutationFn: ({ r, why }) => api.post(`/api/date-requests/${r.id}/reject`, { note: why }),
    onSuccess: (_res, { r }) => {
      setRejecting(null);
      setNote("");
      done(`${r.patient_name} told the date can't change`);
    },
    onError: failed,
  });
  const busy = approve.isPending || reject.isPending;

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
        <table className="docmgmt-list" aria-label="Date change requests from the app">
          <thead>
            <tr>
              <th scope="col">Patient</th>
              <th scope="col">Type</th>
              <th scope="col">Current date</th>
              <th scope="col">Asked for</th>
              <th scope="col">Requested</th>
              <th scope="col">
                {status === "pending" ? (
                  <span className="docmgmt-visually-hidden">Actions</span>
                ) : (
                  "Decision"
                )}
              </th>
            </tr>
          </thead>
          <tbody>
            <TableState
              list={list}
              columns={6}
              empty={
                q.trim() || type !== "all"
                  ? "No requests match these filters."
                  : status === "pending"
                    ? "Nothing waiting. Date changes patients ask for in the app appear here."
                    : "No requests match."
              }
            />
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <PatientCell request={r} />
                </td>
                <td>
                  <span
                    className={`dcr-type dcr-type--${r.kind === "visit" ? "visit" : r.collection}`}
                  >
                    {whatOf(r)}
                  </span>
                  {r.kind === "visit" && r.doctor_name ? (
                    <small className="dcr-sub">{r.doctor_name}</small>
                  ) : null}
                </td>
                <td>{longDate(r.from_date)}</td>
                <td>
                  <strong>{longDate(r.requested_date)}</strong>
                </td>
                <td className="dcr-when">{stamp(r.created_at)}</td>
                <td className="docmgmt-cell-action">
                  {r.status === "pending" ? (
                    <div className="docmgmt-rowactions">
                      <button
                        type="button"
                        className="docmgmt-primary docmgmt-small"
                        disabled={busy}
                        aria-label={`Approve ${r.patient_name}: ${whatOf(r)} on ${longDate(r.requested_date)}`}
                        title={whereMoves(r)}
                        onClick={() =>
                          r.collection === "home" ? setConfirming(r) : approve.mutate(r)
                        }
                      >
                        {approve.isPending && approve.variables?.id === r.id
                          ? "Approving…"
                          : "Approve"}
                      </button>
                      <button
                        type="button"
                        className="docmgmt-del"
                        disabled={busy}
                        aria-label={`Do not approve ${r.patient_name}'s request`}
                        onClick={() => {
                          setNote("");
                          setRejecting(r);
                        }}
                      >
                        Reject
                      </button>
                    </div>
                  ) : (
                    <>
                      <span
                        className={`docmgmt-vstatus docmgmt-vstatus--${
                          r.status === "approved"
                            ? "on"
                            : r.status === "rejected"
                              ? "reject"
                              : "muted"
                        }`}
                      >
                        {r.status === "approved"
                          ? "Approved · from app"
                          : r.status === "rejected"
                            ? "Not approved"
                            : "Withdrawn by patient"}
                      </span>
                      <small>
                        {" "}
                        {r.decided_by ? `by ${r.decided_by} ` : ""}
                        {stamp(r.decided_at)}
                      </small>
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
        open={!!confirming}
        variant="primary"
        title={confirming ? `Move ${confirming.patient_name}'s home collection?` : ""}
        message={
          confirming && (
            <div className="docmgmt-confirmbody">
              <p>
                From {longDate(confirming.from_date)} to{" "}
                <strong>{longDate(confirming.requested_date)}</strong>.
              </p>
              <HomeCollectionDayNotice
                day={homeDay}
                fullHint="Reject the request and ask the patient for another date."
              />
            </div>
          )
        }
        confirmLabel={homeDay.over ? "Approve anyway" : "Approve"}
        cancelLabel="Cancel"
        confirmDisabled={homeDay.full || homeDay.loading}
        busy={approve.isPending}
        onConfirm={() => approve.mutate(confirming)}
        onCancel={() => !approve.isPending && setConfirming(null)}
      />

      <ConfirmModal
        open={!!rejecting}
        title={rejecting ? `Keep ${rejecting.patient_name}'s date?` : ""}
        message={
          rejecting && (
            <div className="docmgmt-confirmbody">
              <p>
                {whatOf(rejecting)} stays on {longDate(rejecting.from_date)}. The patient asked for{" "}
                {longDate(rejecting.requested_date)} and will see your reason in the app.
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
        confirmLabel="Don't approve"
        cancelLabel="Keep pending"
        confirmDisabled={!note.trim()}
        busy={reject.isPending}
        onConfirm={() => reject.mutate({ r: rejecting, why: note.trim() })}
        onCancel={() => !reject.isPending && setRejecting(null)}
      />
    </div>
  );
}

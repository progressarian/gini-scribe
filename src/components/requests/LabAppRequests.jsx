import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import api from "../../services/api";
import { qk } from "../../queries/keys";
import { toast } from "../../stores/uiStore";
import ConfirmModal from "../ui/ConfirmModal";
import ApproveLabRequestDialog from "./ApproveLabRequestDialog";
import { addressOf, longDate, refreshLabAppRequests } from "./labAppRequestShared";
import RequestToolbar from "./RequestToolbar";
import { LabPrice } from "./RequestPrice";
import { PatientCell, TableState } from "./RequestRows";
import useAuthStore from "../../stores/authStore";
import { CAPABILITIES as CAP, hasCapability } from "../../../shared/permissions";
import "../../pages/DoctorManagementPage.css";
import "./DateChangeRequests.css";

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

const STATUSES = [
  { value: "pending", label: "New requests" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Not possible" },
  { value: "all", label: "All" },
];

const COLLECTIONS = [
  { value: "", label: "All collections" },
  { value: "home", label: "Home collection" },
  { value: "hospital", label: "At the hospital" },
  { value: "ghm", label: "Linked to a /ghm visit" },
];

const FILTERS = { status: "pending", collection: "" };
const FIELDS = [
  { key: "status", label: "Status", options: STATUSES },
  { key: "collection", label: "Collection", options: COLLECTIONS },
];
const HOME_NAMES = {
  search: "Search home lab collection",
  filters: "Home lab filters",
  chips: "Home lab list shows",
};
const HOME_FIELDS = FIELDS.filter((f) => f.key !== "collection");

const homePlanLink = (date) =>
  `/giniflow/station/lab/collection?view=home${date ? `&date=${date}` : ""}`;

// Lab tests patients book in the app. Approving a home collection puts the
// patient on the Home view for the chosen day (booked on /ghm by the server);
// hospital ones are approved as they stand.
export default function LabAppRequests({ homeOnly = false }) {
  const [filters, setFilters] = useState(FILTERS);
  const { status } = filters;
  const collection = homeOnly ? "home" : filters.collection;
  const canOpenPlan = useAuthStore((s) =>
    hasCapability(s.currentDoctor, CAP.GINIFLOW_STATION_LAB_COLLECT),
  );
  const [q, setQ] = useState("");
  const [approving, setApproving] = useState(null);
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

  const reject = useMutation({
    mutationFn: ({ r, note }) => api.post(`/api/lab-app-requests/${r.id}/reject`, { note }),
    onSuccess: (_res, { r }) => {
      setRejecting(null);
      setReason("");
      refreshLabAppRequests();
      toast(`${r.patient_name} told the tests can't be booked`, "success");
    },
    onError: (e) => {
      toast(e.response?.data?.error || "Could not save the decision. Try again.", "error");
      refreshLabAppRequests();
    },
  });
  const busy = reject.isPending;
  return (
    <div className="docmgmt docmgmt-embedded dcr">
      <RequestToolbar
        fields={homeOnly ? HOME_FIELDS : FIELDS}
        names={homeOnly ? HOME_NAMES : undefined}
        values={filters}
        defaults={FILTERS}
        onChange={setFilters}
        q={q}
        onSearch={setQ}
        count={list.data ? rows.length : null}
      />

      <div className="docmgmt-panel">
        <table
          className="docmgmt-list dcr-cards"
          aria-label={
            homeOnly ? "Home lab collection booked in the app" : "Lab tests booked in the app"
          }
        >
          <thead>
            <tr>
              <th scope="col">Patient</th>
              <th scope="col">Tests</th>
              <th scope="col">Price offered</th>
              <th scope="col">Collection</th>
              <th scope="col">Day asked for</th>
              <th scope="col">Requested on</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            <TableState
              list={list}
              columns={7}
              empty={
                q.trim() || filters.collection
                  ? "No requests match these filters."
                  : status === "pending"
                    ? homeOnly
                      ? "Nothing waiting. Home lab collections patients book in the app appear here."
                      : "Nothing waiting. Lab tests patients book in the app appear here."
                    : "No requests match."
              }
            />
            {rows.map((r) => (
              <tr key={r.id}>
                <td data-label="Patient">
                  <PatientCell request={r} />
                </td>
                <td className="dcr-what" data-label="Tests">
                  {(r.test_names || []).join(", ")}
                </td>
                <td className="dcr-money" data-label="Price offered">
                  <LabPrice request={r} showTests />
                </td>
                <td className="dcr-place" data-label="Collection">
                  <span className={`dcr-type dcr-type--${r.collection_type}`}>
                    {r.collection_type === "home" ? "Home collection" : "At the hospital"}
                  </span>
                  {r.collection_type === "home" && addressOf(r) && (
                    <small className="dcr-sub">{addressOf(r)}</small>
                  )}
                </td>
                <td data-label="Day asked for">
                  <strong>{longDate(r.preferred_day)}</strong>
                  {r.visit_day && (
                    <small className="docmgmt-reasonline">
                      For the /ghm visit on {longDate(r.visit_day)}
                      {r.visit_doctor ? ` with ${r.visit_doctor}` : ""}
                    </small>
                  )}
                </td>
                <td className="dcr-when" data-label="Requested on">
                  {stamp(r.created_at)}
                </td>
                <td className="docmgmt-cell-action" data-label="Status">
                  {r.status === "pending" ? (
                    <div className="docmgmt-rowactions">
                      <button
                        type="button"
                        className="docmgmt-primary docmgmt-small"
                        disabled={busy}
                        aria-label={`Approve ${r.patient_name}'s lab tests`}
                        onClick={() => setApproving(r)}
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
                          {canOpenPlan ? (
                            <Link to={homePlanLink(r.home_day)}>
                              On Home collection · {longDate(r.home_day)} →
                            </Link>
                          ) : (
                            `On Home collection · ${longDate(r.home_day)}`
                          )}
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

      {approving && (
        <ApproveLabRequestDialog
          key={approving.id}
          request={approving}
          onClose={() => setApproving(null)}
        />
      )}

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

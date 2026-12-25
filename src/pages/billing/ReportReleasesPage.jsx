import { useState } from "react";
import { Check, LockOpen, X } from "lucide-react";
import {
  useApproveReleaseRequest,
  useRejectReleaseRequest,
  useReleaseRequests,
  useWithdrawReleaseRequest,
} from "../../queries/hooks/useReportReleases";
import useDeskRequestsLive from "../../queries/hooks/useDeskRequestsLive";
import useDebounced from "../../hooks/useDebounced";
import useAuthStore from "../../stores/authStore";
import { toast } from "../../stores/uiStore";
import { STATUS_ALL, useRequestFilters } from "../../components/billing/RequestFilters";
import RequestPanel from "../../components/billing/RequestPanel";
import { fromPaise, requestErrorOf } from "../../components/billing/format";
import ReleaseNoteDialog from "../../components/giniflow/ReleaseNoteDialog";
import { RELEASE_STATUS_LABEL } from "../../../shared/reportRelease.js";

const STATUS_OPTIONS = [
  [STATUS_ALL, "All"],
  ["pending", "Waiting"],
  ["approved", "Approved"],
  ["rejected", "Rejected"],
  ["withdrawn", "Withdrawn"],
];
const COLUMNS = [
  { label: "Asked" },
  { label: "Patient" },
  { label: "Payment" },
  { label: "Reason" },
  { label: "Status" },
  { label: "Action", className: "bill-items__actions-head" },
];
const PAGE_SIZE = 20;
const ANSWER_CLASS = { approved: "dreq__answer--yes", rejected: "dreq__answer--no" };

const when = (value) =>
  value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "";

function Status({ row }) {
  return (
    <>
      <span className={`bill-status ${ANSWER_CLASS[row.status] ?? "dreq__tag"}`}>
        {RELEASE_STATUS_LABEL[row.status] ?? row.status}
      </span>
      {row.decided_at ? (
        <div className="dreq__muted">
          {row.decided_by?.name ?? "—"} · {when(row.decided_at)}
        </div>
      ) : null}
      {row.decision_note ? <div className="dreq__muted">{row.decision_note}</div> : null}
    </>
  );
}

function Payment({ row }) {
  if (!row.payment_pending) return <span className="bill-status dreq__answer--yes">Paid</span>;
  return (
    <>
      <span className="bill-status dreq__tag">Payment pending</span>
      <div className="dreq__muted">
        {row.due > 0
          ? `${fromPaise(row.due)} due${row.bills.length ? ` · ${row.bills.join(", ")}` : ""}`
          : "Bill not finalised yet"}
      </div>
    </>
  );
}

function Decide({ acting, onClose }) {
  const approve = useApproveReleaseRequest();
  const reject = useRejectReleaseRequest();
  const rejecting = acting.mode === "reject";
  const { row } = acting;
  return (
    <ReleaseNoteDialog
      title={rejecting ? "Reject report release" : "Release report before payment?"}
      intro={
        rejecting
          ? "The lab sees this note. The report stays held until the bill is paid."
          : "Approving lets the lab upload every report for this visit while the bill is still on credit. Reception still collects the payment."
      }
      patient={{ ...row.patient, visit_date: row.visit_date }}
      due={row.due}
      quote={row.reason}
      label={rejecting ? "Why it is rejected" : "Note for the lab"}
      required={rejecting}
      submitLabel={rejecting ? "Reject release" : "Approve release"}
      pendingLabel={rejecting ? "Rejecting…" : "Approving…"}
      danger={rejecting}
      failText={rejecting ? "Could not reject the request" : "Could not approve the request"}
      onSubmit={async (note) => {
        await (rejecting ? reject : approve).mutateAsync({ id: row.id, note });
        onClose(
          rejecting
            ? `Release rejected for ${row.patient.name}`
            : `Report release approved for ${row.patient.name}`,
          true,
        );
      }}
      onClose={() => onClose()}
    />
  );
}

export default function ReportReleasesPage({ live = true, filters: shared, canDecide = false }) {
  useDeskRequestsLive(live);
  const own = useRequestFilters();
  const filters = shared ?? own;
  const me = useAuthStore((s) => s.currentDoctor?.id ?? null);
  const [page, setPage] = useState(1);
  const [acting, setActing] = useState(null);
  const withdraw = useWithdrawReleaseRequest();
  const search = useDebounced(filters.value.q, 300);
  const status = STATUS_OPTIONS.some(([key]) => key === filters.value.status)
    ? filters.value.status
    : STATUS_ALL;
  const list = useReleaseRequests({
    status,
    q: search,
    from: filters.value.from,
    to: filters.value.to,
    page,
    limit: PAGE_SIZE,
  });

  const close = (message, ok) => {
    setActing(null);
    if (message) toast(message, ok ? "success" : "error");
  };
  const pullBack = (row) =>
    withdraw.mutate(
      { id: row.id },
      {
        onSuccess: () => toast(`Release request withdrawn for ${row.patient.name}`, "success"),
        onError: (e) => toast(requestErrorOf(e, "Could not withdraw the request"), "error"),
      },
    );

  return (
    <RequestPanel
      icon={LockOpen}
      title="Home-collection reports to release before payment"
      count={`${list.data?.waiting ?? 0} waiting`}
      tone={list.data?.waiting ? "results" : "reported"}
      noun="release requests"
      tableLabel="Report release requests"
      columns={COLUMNS}
      list={list}
      loading={list.isLoading || list.isPlaceholderData}
      pageSize={PAGE_SIZE}
      onPage={setPage}
      filters={filters}
      statuses={STATUS_OPTIONS}
      searchPlaceholder="Search by patient name or UHID"
      emptyTitle={
        status === "pending" ? "No release requests waiting today." : "No release requests today."
      }
      emptyText={
        status === "pending"
          ? "Approved and rejected requests are under Status → All."
          : "When the lab asks to release a home-collection report before payment, it appears here."
      }
      renderRow={(row) => (
        <tr>
          <td data-label="Asked">
            <strong>{row.requested_by?.name ?? "—"}</strong>
            <div className="dreq__muted">{when(row.requested_at)}</div>
          </td>
          <td data-label="Patient">
            <strong>{row.patient.name}</strong>
            <div className="dreq__muted">
              {[
                row.patient.file_no,
                row.patient.age ? `${row.patient.age}y` : null,
                row.patient.sex ? String(row.patient.sex)[0] : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
            <div className="dreq__muted">Visit {row.visit_date}</div>
          </td>
          <td data-label="Payment">
            <Payment row={row} />
          </td>
          <td data-label="Reason" className="dreq__reason">
            {row.reason}
          </td>
          <td data-label="Status">
            <Status row={row} />
          </td>
          <td data-label="" className="bill-items__actions">
            {row.status === "pending" && canDecide ? (
              <>
                <button
                  type="button"
                  className="flow-btn flow-btn-primary flow-btn-mini"
                  aria-label={`Approve report release for ${row.patient.name}`}
                  onClick={() => setActing({ row, mode: "approve" })}
                >
                  <Check size={14} aria-hidden="true" />
                  Approve
                </button>
                <button
                  type="button"
                  className="flow-btn flow-btn-ghost flow-btn-mini dreq__reject"
                  aria-label={`Reject report release for ${row.patient.name}`}
                  onClick={() => setActing({ row, mode: "reject" })}
                >
                  <X size={14} aria-hidden="true" />
                  Reject
                </button>
              </>
            ) : row.status === "pending" && row.requested_by?.id === me ? (
              <button
                type="button"
                className="flow-btn flow-btn-ghost flow-btn-mini"
                aria-label={`Withdraw report release request for ${row.patient.name}`}
                disabled={withdraw.isPending}
                onClick={() => pullBack(row)}
              >
                Withdraw
              </button>
            ) : null}
          </td>
        </tr>
      )}
    >
      {acting ? <Decide acting={acting} onClose={close} /> : null}
    </RequestPanel>
  );
}

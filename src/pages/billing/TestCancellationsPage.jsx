import { useEffect, useState } from "react";
import { Check, TestTubeDiagonal, X } from "lucide-react";
import {
  useCancelRequestDetail,
  useCancelRequests,
} from "../../queries/hooks/useTestCancelRequests";
import useDeskRequestsLive from "../../queries/hooks/useDeskRequestsLive";
import useDebounced from "../../hooks/useDebounced";
import { toast } from "../../stores/uiStore";
import { STATUS_ALL, useRequestFilters } from "../../components/billing/RequestFilters";
import RequestPanel from "../../components/billing/RequestPanel";
import CancelDecisionDialog from "../../components/giniflow/CancelDecisionDialog";
import { fromPaise } from "../../components/billing/format";

const STATUS_OPTIONS = [
  [STATUS_ALL, "All"],
  ["pending", "Waiting"],
  ["approved", "Approved"],
  ["rejected", "Rejected"],
  ["withdrawn", "Withdrawn"],
];
const STATUS_TEXT = {
  pending: "Waiting for admin",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};
const STAGE_TEXT = {
  sample_collected: "Sample collected",
  sample_sent: "Sample sent to lab",
  sent_outside: "Sent to outside lab",
  sample_received: "Received at lab",
  processing: "Processing",
  in_progress: "On the machine",
  done: "Machine test done",
};
const COLUMNS = [
  { label: "Asked" },
  { label: "Patient" },
  { label: "Test" },
  { label: "Paid", className: "cxl-num" },
  { label: "Reason" },
  { label: "Status" },
  { label: "Action", className: "bill-items__actions-head" },
];
const PAGE_SIZE = 20;

const when = (value) =>
  value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "";

const stageOf = (target) =>
  target?.kind === "healthray_case"
    ? `HealthRay case ${target.case_no} — collected`
    : STAGE_TEXT[target?.sample_status] || target?.sample_status || "";

function Decision({ row }) {
  if (row.status === "pending") return <span className="bill-status dreq__tag">Waiting</span>;
  if (row.status === "approved") {
    return (
      <>
        <span className="bill-status dreq__answer--yes">Approved</span>
        <div className="dreq__muted">
          Kept {fromPaise(row.charge ?? 0)} ·{" "}
          {row.credit_note
            ? `refund ${fromPaise(row.credit_note.amount)} (${row.credit_note.bill_no})`
            : "no refund"}
        </div>
        <div className="dreq__muted">
          {row.decided_by?.name} · {when(row.decided_at)}
        </div>
        {row.decision_note ? <div className="dreq__muted">{row.decision_note}</div> : null}
      </>
    );
  }
  return (
    <>
      <span className="bill-status dreq__answer--no">{STATUS_TEXT[row.status]}</span>
      <div className="dreq__muted">
        {row.decided_by?.name} · {when(row.decided_at)}
      </div>
      {row.decision_note ? <div className="dreq__muted">{row.decision_note}</div> : null}
    </>
  );
}

function Answer({ acting, onClose }) {
  const detail = useCancelRequestDetail(acting.row.id);
  useEffect(() => {
    if (detail.isError) onClose("Could not load the request — try again");
  }, [detail.isError]);
  if (detail.isLoading || detail.isError) return null;
  const row = acting.row;
  return (
    <CancelDecisionDialog
      mode={acting.mode}
      request={row}
      paid={detail.data.paid}
      defaults={detail.data.defaults}
      patient={{ name: row.patient.name, fileNo: row.patient.file_no }}
      testName={row.target?.test_name ?? "test"}
      stageText={stageOf(row.target)}
      reasonText={row.reason}
      billText={detail.data.bills.filter((b) => b !== "draft").join(", ") || "Draft bill"}
      onClose={() => onClose()}
      onDone={(message) => onClose(message, true)}
    />
  );
}

export default function TestCancellationsPage({ live = true, filters: shared }) {
  useDeskRequestsLive(live);
  const own = useRequestFilters();
  const filters = shared ?? own;
  const [page, setPage] = useState(1);
  const [acting, setActing] = useState(null);
  const search = useDebounced(filters.value.q, 300);
  const status = STATUS_OPTIONS.some(([key]) => key === filters.value.status)
    ? filters.value.status
    : STATUS_ALL;
  const list = useCancelRequests({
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

  return (
    <RequestPanel
      icon={TestTubeDiagonal}
      title="Test cancellations after collection"
      count={`${list.data?.waiting ?? 0} waiting`}
      tone={list.data?.waiting ? "results" : "reported"}
      noun="cancellation requests"
      tableLabel="Test cancellation requests"
      columns={COLUMNS}
      list={list}
      pageSize={PAGE_SIZE}
      onPage={setPage}
      filters={filters}
      statuses={STATUS_OPTIONS}
      searchPlaceholder="Search by patient name, UHID or test"
      emptyTitle={
        status === "pending"
          ? "No cancellation requests waiting today."
          : "No cancellation requests today."
      }
      emptyText={
        status === "pending"
          ? "Approved and rejected requests are under Status → All."
          : "Requests from the lab, machine room and reception appear here."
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
              {row.patient.file_no}
              {row.patient.age ? ` · ${row.patient.age}` : ""}
              {row.patient.sex ? `${String(row.patient.sex)[0]}` : ""}
            </div>
          </td>
          <td data-label="Test">
            <strong>{row.target?.test_name}</strong>
            <div className="dreq__muted">{stageOf(row.target)}</div>
          </td>
          <td data-label="Paid" className="cxl-num">
            {row.paid === null ? "—" : fromPaise(row.paid)}
          </td>
          <td data-label="Reason" className="dreq__reason">
            {row.reason}
          </td>
          <td data-label="Status">
            <Decision row={row} />
          </td>
          <td data-label="" className="bill-items__actions">
            {row.status === "pending" ? (
              <>
                <button
                  type="button"
                  className="flow-btn flow-btn-primary flow-btn-mini"
                  aria-label={`Answer cancellation of ${row.target?.test_name} for ${row.patient.name}`}
                  onClick={() => setActing({ row, mode: "approve" })}
                >
                  <Check size={14} aria-hidden="true" />
                  Answer
                </button>
                <button
                  type="button"
                  className="flow-btn flow-btn-ghost flow-btn-mini dreq__reject"
                  aria-label={`Reject cancellation of ${row.target?.test_name} for ${row.patient.name}`}
                  onClick={() => setActing({ row, mode: "reject" })}
                >
                  <X size={14} aria-hidden="true" />
                  Reject
                </button>
              </>
            ) : null}
          </td>
        </tr>
      )}
    >
      {acting ? <Answer acting={acting} onClose={close} /> : null}
    </RequestPanel>
  );
}

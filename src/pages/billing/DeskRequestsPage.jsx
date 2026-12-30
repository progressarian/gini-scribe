import { ageSex } from "../../components/billing/audit/auditText";
import { useState } from "react";
import useDebounced from "../../hooks/useDebounced";
import { Check, ReceiptText, X } from "lucide-react";
import { useRequestSearch } from "../../queries/hooks/useBillingRequests";
import useDeskRequestsLive from "../../queries/hooks/useDeskRequestsLive";
import { toast } from "../../stores/uiStore";
import DeskRequestDecisionDialog from "../../components/billing/DeskRequestDecisionDialog";
import ExtraLimitDialog from "../../components/billing/ExtraLimitDialog";
import DeskRequestItemDialog from "../../components/billing/DeskRequestItemDialog";
import { STATUS_ALL, useRequestFilters } from "../../components/billing/RequestFilters";
import RequestPanel from "../../components/billing/RequestPanel";
import { fromPaise } from "../../components/billing/format";
import { refundLegsText, refundModeText } from "../../components/billing/counter/lineText";
import { formatDate, formatDateTime } from "../../../shared/dateFormat.js";

const when = (value) => formatDateTime(value);

export const subjectOf = (request) =>
  request.kind === "credit_limit"
    ? `pay later limit of ${fromPaise(request.credit_limit?.asked ?? 0)}`
    : request.kind === "deposit_refund"
      ? `deposit refund of ${fromPaise(request.deposit_refund?.amount ?? 0)}`
      : request.kind === "refund"
        ? `refund on bill ${request.bill_no ?? ""}`.trim()
        : request.kind === "new_item"
          ? (request.proposed_name ?? "a new item")
          : (request.item?.name ?? "that item");

const billLabel = (billNo) => (billNo ? `bill ${billNo}` : "this visit's draft bill");

function Patient({ request }) {
  if (!request.patient) return <span className="dreq__muted">No patient — a new item only</span>;
  return (
    <>
      <strong>{request.patient.name}</strong>
      <div className="dreq__muted">
        {[request.patient.file_no, ageSex(request.patient)].filter(Boolean).join(" · ")}
      </div>
      {request.visit_date ? (
        <div className="dreq__muted">Visit {formatDate(request.visit_date)}</div>
      ) : null}
    </>
  );
}

function RefundWanted({ request }) {
  const { refund } = request;
  const preview = refund.preview;
  return (
    <>
      <strong>Bill {request.bill_no}</strong>
      <span className="bill-status dreq__tag dreq__tag--refund">Refund</span>
      {preview ? (
        <>
          <ul className="dreq__lines" aria-label={`Lines to refund on bill ${request.bill_no}`}>
            {preview.lines.map((line) => (
              <li key={line.line_id}>
                {line.bill_name} × {line.quantity} — {fromPaise(line.patient_payable)}
              </li>
            ))}
          </ul>
          <div className="dreq__muted">
            {preview.refund.due > 0
              ? `${fromPaise(preview.refund.due)} goes back — ${refundLegsText(preview.refund.legs, fromPaise)}`
              : "No money goes back"}
          </div>
          {preview.refund.against_balance > 0 ? (
            <div className="dreq__muted">
              {fromPaise(preview.refund.against_balance)} reduces the balance still owed first
            </div>
          ) : null}
          {preview.tests_done.length ? (
            <div className="dreq__muted">
              Already done: {preview.tests_done.join(", ")} — approving needs your note
            </div>
          ) : null}
        </>
      ) : refund.preview_error ? (
        <div className="dreq__muted">{refund.preview_error}</div>
      ) : null}
      <div className="dreq__muted">Asked for: {refundModeText(refund.requested_mode)}</div>
    </>
  );
}

function DepositRefundWanted({ request }) {
  const wanted = request.deposit_refund;
  return (
    <>
      <span className="bill-status dreq__tag dreq__tag--refund">Deposit refund</span>
      <div>
        Pay back <strong>{fromPaise(wanted.amount)}</strong> from the deposit (balance{" "}
        {fromPaise(wanted.balance)})
      </div>
      <div className="dreq__muted">Asked for: {refundModeText(wanted.requested_mode)}</div>
    </>
  );
}

function CreditLimitWanted({ request }) {
  const wanted = request.credit_limit;
  return (
    <>
      <span className="bill-status dreq__tag dreq__tag--new">Pay later limit</span>
      <div>
        New limit <strong>{fromPaise(wanted.asked)}</strong>
      </div>
      <div className="dreq__muted">
        Credit used {fromPaise(wanted.owed)} · usual limit{" "}
        {wanted.standard === null ? "not set" : fromPaise(wanted.standard)}
      </div>
    </>
  );
}

function Wanted({ request }) {
  if (request.kind === "credit_limit") return <CreditLimitWanted request={request} />;
  if (request.kind === "deposit_refund") return <DepositRefundWanted request={request} />;
  if (request.kind === "refund") return <RefundWanted request={request} />;
  const newItem = request.kind === "new_item";
  return (
    <>
      <strong>{subjectOf(request)}</strong>
      <span className={`bill-status dreq__tag dreq__tag--${newItem ? "new" : "again"}`}>
        {newItem ? "New item" : "Bill again"}
      </span>
      {newItem ? (
        request.proposed_group ? (
          <div className="dreq__muted">Group: {request.proposed_group}</div>
        ) : null
      ) : (
        <div className="dreq__muted">
          {request.item?.code ? `${request.item.code} · ` : ""}already on{" "}
          {billLabel(request.bill_no)}
        </div>
      )}
    </>
  );
}

function Answer({ request }) {
  if (request.status === "rejected") {
    return (
      <>
        <span className="bill-status dreq__answer--no">Rejected</span>
        <div className="dreq__muted">{request.decision_note}</div>
      </>
    );
  }
  if (request.kind === "credit_limit") {
    return (
      <>
        <span className="bill-status dreq__answer--yes">Limit approved</span>
        <div className="dreq__muted">
          Can owe up to {fromPaise(request.credit_limit.approved)} until it is removed
        </div>
        {request.decision_note ? <div className="dreq__muted">{request.decision_note}</div> : null}
      </>
    );
  }
  if (request.kind === "deposit_refund") {
    return (
      <>
        <span className="bill-status dreq__answer--yes">
          {request.status === "used" ? "Deposit paid back" : "Deposit refund approved"}
        </span>
        <div className="dreq__muted">
          {fromPaise(request.deposit_refund.amount)} by{" "}
          {refundModeText(request.deposit_refund.approved_mode)}
          {request.deposit_refund.mode_reason ? ` — ${request.deposit_refund.mode_reason}` : ""}
        </div>
        {request.decision_note ? <div className="dreq__muted">{request.decision_note}</div> : null}
      </>
    );
  }
  if (request.kind === "refund") {
    const note = request.refund.credit_note;
    return (
      <>
        <span className="bill-status dreq__answer--yes">Refund approved</span>
        {note ? (
          <div className="dreq__muted">
            Credit note {note.bill_no} · credited {fromPaise(note.payable)} · refunded{" "}
            {fromPaise(note.refunded)}
          </div>
        ) : null}
        <div className="dreq__muted">
          {refundModeText(request.refund.approved_mode)}
          {request.refund.mode_reason ? ` — ${request.refund.mode_reason}` : ""}
        </div>
        {request.decision_note ? <div className="dreq__muted">{request.decision_note}</div> : null}
      </>
    );
  }
  if (request.kind === "new_item") {
    return (
      <>
        <span className="bill-status dreq__answer--yes">Item created</span>
        <div className="dreq__muted">
          {[request.created_item?.code, request.created_item?.name].filter(Boolean).join(" — ")}
        </div>
        {request.decision_note ? <div className="dreq__muted">{request.decision_note}</div> : null}
      </>
    );
  }
  return (
    <>
      <span className="bill-status dreq__answer--yes">Approved</span>
      <div className="dreq__muted">
        {request.usable
          ? "Usable — waiting for the desk to bill it"
          : `Used on ${billLabel(request.used_on?.bill_no)}`}
      </div>
      {request.decision_note ? <div className="dreq__muted">{request.decision_note}</div> : null}
    </>
  );
}

export const DESK_STATUSES = [
  [STATUS_ALL, "All"],
  ["pending", "Waiting"],
  ["approved", "Approved"],
  ["rejected", "Rejected"],
  ["used", "Used"],
  ["withdrawn", "Withdrawn"],
];

const DESK_KINDS = [
  ["", "All kinds"],
  ["refund", "Refund"],
  ["deposit_refund", "Deposit refund"],
  ["new_item", "New item"],
  ["repeat_item", "Bill again"],
  ["credit_limit", "Pay later limit"],
];

const COLUMNS = [
  { label: "Asked by" },
  { label: "Patient" },
  { label: "What for" },
  { label: "Why" },
  { label: "Status" },
  { label: "Actions", className: "bill-items__actions-head" },
];

const PAGE_SIZE = 20;

function Status({ request }) {
  if (request.status === "pending") {
    return <span className="bill-status dreq__tag">Waiting</span>;
  }
  if (request.status === "withdrawn") {
    return <span className="bill-status dreq__answer--no">Withdrawn</span>;
  }
  return (
    <>
      <Answer request={request} />
      {request.decided_by?.name ? (
        <div className="dreq__muted">
          {request.decided_by.name} · {when(request.decided_at)}
        </div>
      ) : null}
    </>
  );
}

function Actions({ request, onAct }) {
  if (request.kind === "credit_limit" && request.status === "approved") {
    return (
      <button
        type="button"
        className="flow-btn flow-btn-ghost flow-btn-mini dreq__reject"
        aria-label={`Remove extra limit of ${request.patient?.name ?? "this patient"}`}
        onClick={() => onAct(request, "remove-limit")}
      >
        <X size={14} aria-hidden="true" />
        Remove extra limit
      </button>
    );
  }
  if (request.status !== "pending") return null;
  const subject = subjectOf(request);
  const newItem = request.kind === "new_item";
  return (
    <>
      <button
        type="button"
        className="flow-btn flow-btn-primary flow-btn-mini"
        aria-label={
          newItem
            ? `Create item for ${subject}`
            : ["refund", "deposit_refund", "credit_limit"].includes(request.kind)
              ? `Approve ${subject}`
              : `Approve billing ${subject} again`
        }
        onClick={() => onAct(request, newItem ? "create" : "approve")}
      >
        <Check size={14} aria-hidden="true" />
        {newItem ? "Create item" : "Approve"}
      </button>
      <button
        type="button"
        className="flow-btn flow-btn-ghost flow-btn-mini dreq__reject"
        aria-label={`Reject request for ${subject}`}
        onClick={() => onAct(request, "reject")}
      >
        <X size={14} aria-hidden="true" />
        Reject
      </button>
    </>
  );
}

function RequestRow({ request, onAct }) {
  return (
    <tr>
      <td data-label="Asked by">
        <strong>{request.requested_by?.name ?? "The desk"}</strong>
        <div className="dreq__muted">{when(request.requested_at)}</div>
      </td>
      <td data-label="Patient">
        <Patient request={request} />
      </td>
      <td data-label="What for">
        <Wanted request={request} />
      </td>
      <td data-label="Why" className="dreq__reason">
        {request.reason}
      </td>
      <td data-label="Status">
        <Status request={request} />
      </td>
      <td data-label="" className="bill-items__actions">
        <Actions request={request} onAct={onAct} />
      </td>
    </tr>
  );
}

export default function DeskRequestsPage({ live = true, filters: shared }) {
  useDeskRequestsLive(live);
  const own = useRequestFilters();
  const filters = shared ?? own;
  const [page, setPage] = useState(1);
  const [acting, setActing] = useState(null);
  const q = useDebounced(filters.value.q, 300);
  const status = DESK_STATUSES.some(([key]) => key === filters.value.status)
    ? filters.value.status
    : STATUS_ALL;
  const list = useRequestSearch({ ...filters.value, status, q, page, limit: PAGE_SIZE });
  const close = (message) => {
    setActing(null);
    if (message) toast(message, "success");
  };

  return (
    <RequestPanel
      icon={ReceiptText}
      title="Billing requests"
      count={list.data?.total}
      noun="requests"
      tableLabel="Billing requests"
      columns={COLUMNS}
      list={list}
      pageSize={PAGE_SIZE}
      onPage={setPage}
      filters={filters}
      statuses={DESK_STATUSES}
      kinds={DESK_KINDS}
      searchPlaceholder="Search by patient name, UHID, bill no or item"
      emptyTitle={status === "pending" ? "No requests waiting today." : "No requests today."}
      emptyText={
        status === "pending"
          ? "Approved and rejected requests are under Status → All."
          : "Requests from the billing desk appear here."
      }
      renderRow={(request) => (
        <RequestRow request={request} onAct={(r, mode) => setActing({ request: r, mode })} />
      )}
    >
      {acting?.mode === "create" ? (
        <DeskRequestItemDialog
          key={acting.request.id}
          request={acting.request}
          onClose={() => setActing(null)}
          onDone={close}
        />
      ) : null}
      {acting?.mode === "remove-limit" ? (
        <ExtraLimitDialog
          key={acting.request.id}
          request={acting.request}
          onClose={() => setActing(null)}
          onDone={close}
        />
      ) : null}
      {acting && ["approve", "reject"].includes(acting.mode) ? (
        <DeskRequestDecisionDialog
          key={`${acting.request.id}-${acting.mode}`}
          request={acting.request}
          mode={acting.mode}
          subject={subjectOf(acting.request)}
          onClose={() => setActing(null)}
          onDone={close}
        />
      ) : null}
    </RequestPanel>
  );
}

import { useState } from "react";
import useDebounced from "../../hooks/useDebounced";
import { Check, X } from "lucide-react";
import { useRequestSearch } from "../../queries/hooks/useBillingRequests";
import useDeskRequestsLive from "../../queries/hooks/useDeskRequestsLive";
import { toast } from "../../stores/uiStore";
import DeskRequestDecisionDialog from "../../components/billing/DeskRequestDecisionDialog";
import DeskRequestItemDialog from "../../components/billing/DeskRequestItemDialog";
import Pagination from "../../components/ui/Pagination";
import RequestFilters, {
  STATUS_ALL,
  useRequestFilters,
} from "../../components/billing/RequestFilters";
import DayGroups, { OlderWaiting } from "../../components/billing/DayGroups";
import { fromPaise } from "../../components/billing/format";
import { refundLegsText, refundModeText } from "../../components/billing/counter/lineText";
import "../../styles/flow.css";
import "../flow/FlowSettings.css";
import "./billing.css";
import "./billingUi.css";
import "./deskRequests.css";
import "../../components/giniflow/cancelRequests.css";
import "../../components/billing/deskRequestsInbox.css";

const when = (value) =>
  value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "";

export const subjectOf = (request) =>
  request.kind === "deposit_refund"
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
        {[request.patient.file_no, request.patient.age ? `${request.patient.age}y` : null]
          .filter(Boolean)
          .join(" · ")}
      </div>
      {request.visit_date ? <div className="dreq__muted">Visit {request.visit_date}</div> : null}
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

function Wanted({ request }) {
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
            : request.kind === "refund" || request.kind === "deposit_refund"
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
  const rows = list.data?.rows ?? [];
  const close = (message) => {
    setActing(null);
    if (message) toast(message, "success");
  };

  return (
    <div className="flow-root fset bill-ui dreq-page">
      <div className="flow-card bill-stack">
        <div className="fset__cardhead">
          <h2 className="flow-sec-title">Billing requests</h2>
          {list.data ? <span className="fset__count">{list.data.total}</span> : null}
        </div>
        <RequestFilters
          filters={filters}
          statuses={DESK_STATUSES}
          kinds={DESK_KINDS}
          searchPlaceholder="Search by patient name, UHID, bill no or item"
          onChange={() => setPage(1)}
        />
        <OlderWaiting
          count={list.data?.olderWaiting ?? 0}
          onShow={() => {
            filters.set({ status: "pending", from: "", to: "" });
            setPage(1);
          }}
        />
        {list.isLoading ? (
          <div className="fset__cardsub" role="status">
            Loading requests…
          </div>
        ) : list.isError ? (
          <div className="cxl-empty" role="alert">
            <strong>Unable to load requests.</strong>
            <span>Please try again. If the problem continues, contact an administrator.</span>
            <button
              type="button"
              className="flow-btn flow-btn-ghost"
              onClick={() => list.refetch()}
            >
              Try again
            </button>
          </div>
        ) : rows.length ? (
          <>
            <div className="fset__scroll fset__scroll--wide">
              <table className="flow-table" aria-label="Billing requests">
                <thead>
                  <tr>
                    <th>Asked by</th>
                    <th>Patient</th>
                    <th>What for</th>
                    <th>Why</th>
                    <th>Status</th>
                    <th className="bill-items__actions-head">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  <DayGroups
                    rows={rows}
                    days={list.data.days}
                    columns={6}
                    renderRow={(request) => (
                      <RequestRow
                        request={request}
                        onAct={(r, mode) => setActing({ request: r, mode })}
                      />
                    )}
                  />
                </tbody>
              </table>
            </div>
            <Pagination
              page={list.data.page}
              pageSize={PAGE_SIZE}
              total={list.data.total}
              onChange={setPage}
              disabled={list.isFetching}
              unit="requests"
            />
          </>
        ) : (
          <div className="cxl-empty">
            <strong>
              {!filters.isDefault
                ? "No requests match these filters."
                : status === "pending"
                  ? "No requests waiting today."
                  : "No requests today."}
            </strong>
            {filters.isDefault ? (
              <span>
                {status === "pending"
                  ? "Approved and rejected requests are under Status → All."
                  : "Requests from the billing desk appear here."}
              </span>
            ) : (
              <button
                type="button"
                className="flow-btn flow-btn-ghost"
                onClick={() => {
                  filters.reset();
                  setPage(1);
                }}
              >
                Clear filters
              </button>
            )}
          </div>
        )}
      </div>

      {acting?.mode === "create" ? (
        <DeskRequestItemDialog
          key={acting.request.id}
          request={acting.request}
          onClose={() => setActing(null)}
          onDone={close}
        />
      ) : null}
      {acting && acting.mode !== "create" ? (
        <DeskRequestDecisionDialog
          key={`${acting.request.id}-${acting.mode}`}
          request={acting.request}
          mode={acting.mode}
          subject={subjectOf(acting.request)}
          onClose={() => setActing(null)}
          onDone={close}
        />
      ) : null}
    </div>
  );
}

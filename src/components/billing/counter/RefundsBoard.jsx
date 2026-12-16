import { useEffect, useRef, useState } from "react";
import { DEPOSIT_MODE } from "../../../../shared/billingVocab.js";
import {
  depositSlipPdfHref,
  refundReceiptPdfHref,
  usePayOutDepositRefund,
  useRefundBoard,
} from "../../../queries/hooks/useBilling";
import { errorOf, fromPaise } from "../format";
import { PAYMENT_MODE_LABEL, refundLegsText, refundModeText } from "./lineText";
import { PdfButton } from "./PdfViewer";

const SEARCH_MIN = 2;

const SECTIONS = [
  {
    key: "to_pay",
    title: "Approved — pay out now",
    empty: "No approved refund is waiting to be paid back.",
  },
  { key: "waiting", title: "Waiting for admin", empty: "No refund request is waiting." },
  { key: "rejected", title: "Rejected", empty: "No refund was rejected in these dates." },
  { key: "paid", title: "Paid back", empty: "No refund was paid back in these dates." },
];

const clock = (iso) =>
  iso
    ? new Date(iso).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Asia/Kolkata",
      })
    : "—";

function DepositAmount({ row }) {
  if (row.group === "rejected") return "—";
  const amount = row.amounts.credited;
  const lead =
    row.group === "paid"
      ? `${fromPaise(amount)} paid back`
      : row.group === "waiting"
        ? `${fromPaise(amount)} to go back`
        : `${fromPaise(amount)} to pay back`;
  return (
    <>
      <strong>{lead}</strong>
      <span className="bc-head__meta"> · from the deposit</span>
    </>
  );
}

function DepositPayOut({ row }) {
  const pay = usePayOutDepositRefund();
  const [reference, setReference] = useState("");
  const [error, setError] = useState(null);
  const mode = row.approved_mode;
  const needsReference = mode !== "cash";
  const payOut = async () => {
    setError(null);
    try {
      await pay.mutateAsync({
        requestId: row.request_id,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
      });
    } catch (e) {
      setError(errorOf(e, "The refund could not be paid out"));
    }
  };
  return (
    <div className="bc-deposit__payout">
      {needsReference && (
        <input
          className="bc-field__in"
          maxLength={60}
          aria-label={`${PAYMENT_MODE_LABEL[mode]} reference for ${row.patient.name}`}
          placeholder={`${PAYMENT_MODE_LABEL[mode]} reference (optional)`}
          value={reference}
          onChange={(e) => setReference(e.target.value)}
        />
      )}
      <button type="button" className="st-btn st-btn-grn" disabled={pay.isPending} onClick={payOut}>
        {pay.isPending
          ? "Paying back…"
          : `Pay back ${fromPaise(row.amounts.to_pay)} by ${PAYMENT_MODE_LABEL[mode]}`}
      </button>
      {error && (
        <div className="bc-err" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

function Amount({ row }) {
  if (row.kind === "deposit_refund") return <DepositAmount row={row} />;
  const { credited, paid_back: paidBack, to_pay: toPay, against_balance: offBalance } = row.amounts;
  if (row.group === "rejected") return "—";
  if (row.group === "waiting" && !row.preview) {
    return <span className="bc-head__meta">{row.preview_error || "—"}</span>;
  }
  const kept = row.approved_mode === DEPOSIT_MODE;
  const lead =
    row.group === "paid"
      ? `${fromPaise(paidBack)} ${kept ? "kept as deposit" : "paid back"}`
      : row.group === "waiting"
        ? `${fromPaise(toPay)} to go back`
        : `${fromPaise(toPay)} to pay back`;
  const legs = row.group === "waiting" ? row.preview?.refund.legs : null;
  return (
    <>
      <strong>{lead}</strong>
      <span className="bc-head__meta">
        {" "}
        · credited {fromPaise(credited)}
        {row.group === "to_pay" && paidBack > 0 ? ` · ${fromPaise(paidBack)} paid back` : ""}
        {offBalance > 0 ? ` · ${fromPaise(offBalance)} off what is owed` : ""}
        {legs?.length ? ` · ${refundLegsText(legs, fromPaise)}` : ""}
      </span>
    </>
  );
}

function Mode({ row }) {
  if (!row.approved_mode) return `Asked: ${refundModeText(row.requested_mode)}`;
  const changed = row.approved_mode !== row.requested_mode;
  return (
    <>
      {refundModeText(row.approved_mode)}
      {changed && (
        <span className="bc-head__meta">
          {" "}
          · asked {refundModeText(row.requested_mode)}
          {row.mode_reason ? ` — ${row.mode_reason}` : ""}
        </span>
      )}
    </>
  );
}

function Reason({ row }) {
  const { label, note } = row.reason;
  return (
    <>
      {label || note || "—"}
      {label && note && <span className="bc-head__meta"> — {note}</span>}
      {row.status === "rejected" && (
        <div className="bc-err">
          Rejected by {row.decided_by?.name ?? "the admin"}
          {row.decision_note ? `: ${row.decision_note}` : ""}
        </div>
      )}
    </>
  );
}

function When({ row }) {
  const decided = row.status === "rejected" ? "Rejected" : "Approved";
  const discount = row.kind === "discount";
  return (
    <>
      <div>
        {discount ? "Discount given" : "Asked"} {clock(row.requested_at)} by{" "}
        {row.requested_by?.name ?? "System"}
      </div>
      {row.decided_at && !discount && (
        <div className="bc-head__meta">
          {decided} {clock(row.decided_at)} by {row.decided_by?.name ?? "the admin"}
        </div>
      )}
      {row.paid_at && (
        <div className="bc-head__meta">
          {row.approved_mode === DEPOSIT_MODE ? "Kept as deposit" : "Paid back"}{" "}
          {clock(row.paid_at)}
          {row.paid_by ? ` by ${row.paid_by}` : ""}
        </div>
      )}
    </>
  );
}

function RefundRow({ row, onOpen }) {
  return (
    <tr data-request={row.key}>
      <td data-label="Patient">
        {row.patient.name}
        <span className="bc-head__meta"> · {row.patient.file_no || "—"}</span>
      </td>
      <td data-label="Bill">
        {row.kind === "deposit_refund" ? (
          "Deposit"
        ) : (
          <>
            {row.bill_no}
            <span className="bc-head__meta"> · visit {row.visit_date || row.bill_date || "—"}</span>
          </>
        )}
      </td>
      <td data-label="Credit note">
        {row.kind === "deposit_refund" ? "Deposit refund" : row.credit_note?.bill_no || "—"}
        {row.kind === "discount" && <span className="bc-head__meta"> · discount</span>}
        {row.kind === "test_cancel" && (
          <span className="bc-head__meta"> · cancelled after collection</span>
        )}
      </td>
      <td data-label="Amount">
        <Amount row={row} />
      </td>
      <td data-label="Mode">
        <Mode row={row} />
      </td>
      <td data-label="Reason">
        <Reason row={row} />
      </td>
      <td data-label="When">
        <When row={row} />
      </td>
      <td data-label="" className="bc-cell-actions">
        {row.kind === "deposit_refund" ? (
          <>
            {row.group === "to_pay" && <DepositPayOut row={row} />}
            {row.group === "waiting" && (
              <span className="bc-head__meta">An admin approves it in Requests</span>
            )}
            {row.group === "paid" && row.deposit_entry_id && (
              <PdfButton
                className="st-btn st-btn-g"
                href={depositSlipPdfHref(row.deposit_entry_id)}
                title={`Deposit refund ${row.patient.name}`}
                fileName={`DepositRefund_${row.patient.file_no || row.patient.id}.pdf`}
              >
                Print refund receipt
              </PdfButton>
            )}
          </>
        ) : (
          <button
            type="button"
            className={`st-btn ${row.group === "to_pay" ? "st-btn-grn" : "st-btn-g"}`}
            aria-label={`Open bill ${row.bill_no}`}
            onClick={() => onOpen(row)}
          >
            {row.group === "to_pay" ? "Open to pay out" : "Open"}
          </button>
        )}
        {row.kind !== "deposit_refund" && row.group === "paid" && row.amounts.paid_back > 0 && (
          <PdfButton
            className="st-btn st-btn-g"
            href={refundReceiptPdfHref(row.credit_note.id)}
            title={`Refund receipt ${row.credit_note.bill_no || ""}`.trim()}
            fileName={`RefundReceipt_${row.credit_note.bill_no || row.credit_note.id}.pdf`}
          >
            Print refund receipt
          </PdfButton>
        )}
      </td>
    </tr>
  );
}

function Section({ section, rows, count, more, open, onToggle, onOpen }) {
  const id = `bc-refunds-${section.key}`;
  return (
    <section className="bc-card" aria-labelledby={`${id}-head`}>
      <h3 className="bc-card__title" id={`${id}-head`}>
        <button
          type="button"
          className="bc-group bc-group--toggle"
          aria-expanded={open}
          aria-controls={id}
          onClick={onToggle}
        >
          <span className="bc-group__caret" aria-hidden="true">
            {open ? "▾" : "▸"}
          </span>
          {section.title}
          <span className="bc-count">{count}</span>
        </button>
      </h3>
      <div id={id} hidden={!open}>
        {!rows.length && <div className="empty-note">{section.empty}</div>}
        {!!rows.length && (
          <div className="ltablewrap bc-stack">
            <table className="ltable" aria-label={section.title}>
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Bill</th>
                  <th>Credit note</th>
                  <th>Amount</th>
                  <th>Mode</th>
                  <th>Reason</th>
                  <th>When</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <RefundRow key={row.key} row={row} onOpen={onOpen} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {more && (
          <p className="bc-head__meta">
            Showing the first {rows.length} of {count} — search or narrow the dates to see the rest.
          </p>
        )}
      </div>
    </section>
  );
}

const NO_FILTERS = {};

export function approvedRefundText(rows) {
  const total = fromPaise(rows.reduce((sum, row) => sum + row.amounts.to_pay, 0));
  if (rows.length === 1) {
    return rows[0].kind === "discount"
      ? `Discount to pay back for ${rows[0].patient.name} — ${total}`
      : `Refund approved for ${rows[0].patient.name} — ${total} to pay back`;
  }
  return `${rows.length} refunds and discounts to pay back — ${total}`;
}

export function useRefundsToPay(enabled, onApproved) {
  const { data } = useRefundBoard(NO_FILTERS, { enabled });
  const seen = useRef(null);
  const told = useRef(onApproved);
  told.current = onApproved;
  const rows = data?.groups.to_pay;

  useEffect(() => {
    if (!rows) return;
    const fresh = seen.current ? rows.filter((row) => !seen.current.has(row.key)) : [];
    seen.current = new Set(rows.map((row) => row.key));
    if (fresh.length) told.current(fresh);
  }, [rows]);

  return data?.counts.to_pay ?? 0;
}

const filtersOf = (q, from, to) =>
  Object.fromEntries(
    Object.entries({ q: q.length >= SEARCH_MIN ? q : "", from, to }).filter(([, v]) => v),
  );

export default function RefundsBoard({ onOpen }) {
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [open, setOpen] = useState({ to_pay: true, waiting: false, rejected: false, paid: false });
  const { data, isLoading, error } = useRefundBoard(filtersOf(q, from, to));
  const counts = data?.counts;

  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!data?.q || !counts) return;
    setOpen((was) =>
      Object.fromEntries(SECTIONS.map(({ key }) => [key, was[key] || counts[key] > 0])),
    );
  }, [data?.q, counts?.to_pay, counts?.waiting, counts?.rejected, counts?.paid]);

  const toggle = (key) => () => setOpen((was) => ({ ...was, [key]: !was[key] }));

  return (
    <div className="bc-refunds">
      <section className="bc-card" aria-label="Find refunds">
        <div className="bc-refunds__bar">
          <h3 className="bc-card__title bc-refunds__title">Refunds</h3>
          {data && (
            <p className="bc-head__meta" aria-live="polite" data-testid="refunds-to-pay-total">
              {counts.to_pay === 1 ? "1 refund" : `${counts.to_pay} refunds`} to pay back ·{" "}
              {fromPaise(data.to_pay_total)} · {counts.waiting} waiting for admin
            </p>
          )}
          <div className="bc-refunds__filters" role="search" aria-label="Refund filters">
            <input
              className="bc-field__in bc-refunds__search"
              type="search"
              aria-label="Search refunds"
              value={search}
              placeholder="Search name, file no, bill or CN no"
              onChange={(e) => setSearch(e.target.value)}
            />
            <input
              className="bc-field__in bc-refunds__date"
              type="date"
              aria-label="Rejected or paid back from"
              title="Rejected or paid back from — approved and waiting refunds always show"
              value={from || data?.from || ""}
              max={to || data?.to || undefined}
              onChange={(e) => setFrom(e.target.value)}
            />
            <span className="bc-head__meta" aria-hidden="true">
              –
            </span>
            <input
              className="bc-field__in bc-refunds__date"
              type="date"
              aria-label="Rejected or paid back to"
              title="Rejected or paid back to — approved and waiting refunds always show"
              value={to || data?.to || ""}
              min={from || data?.from || undefined}
              onChange={(e) => setTo(e.target.value)}
            />
          </div>
        </div>
        {isLoading && <div className="empty-note">Loading…</div>}
        {error && <div className="bc-err">{errorOf(error, "The refunds could not be read")}</div>}
      </section>
      {data &&
        SECTIONS.map((section) => (
          <Section
            key={section.key}
            section={section}
            rows={data.groups[section.key]}
            count={counts[section.key]}
            more={data.more[section.key]}
            open={open[section.key]}
            onToggle={toggle(section.key)}
            onOpen={onOpen}
          />
        ))}
    </div>
  );
}

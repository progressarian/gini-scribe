import {
  AUDIT_BILL_KINDS,
  AUDIT_CLAIM_STATUSES,
  AUDIT_ITEM_KINDS,
  AUDIT_LINE_SOURCES,
  AUDIT_PAYMENT_MODES,
  AUDIT_PAYMENT_STATES,
  AUDIT_STATUSES,
  labelOf,
} from "../../../../shared/billingAudit";
import { fromPaise } from "../format";
import PinnableTable from "../PinnableTable";
import AuditPill, { PAYMENT_TONE, STATUS_TONE } from "./AuditPill";
import BillActions from "./BillActions";
import NetOfRefunds from "./NetOfRefunds";
import ViewBill from "./ViewBill";
import { MONEY_PARTS, ageSex, billNoText, dash, percentOf } from "./auditText";
import { formatDateTime } from "../../../../shared/dateFormat.js";

function MoneyCell({ row, part }) {
  const amount = row.amounts[part.field];
  const percent = part.percentOf ? percentOf(amount, row.amounts[part.percentOf]) : null;
  const tax = part.key === "payable" && row.amounts.tax > 0 ? row.amounts.tax : 0;
  return (
    <>
      <strong>{fromPaise(amount)}</strong>
      {percent ? <div className="audit-pct">{percent} off</div> : null}
      {tax ? <div className="flow-muted">Incl. {fromPaise(tax)} tax</div> : null}
      {part.lessRefunds ? <NetOfRefunds net={amount} refunded={row.amounts.refunded} /> : null}
    </>
  );
}

const NUM = "audit-num";

const BILL_COLUMNS = [
  { key: "serial", header: "S.No", className: NUM, cell: (row) => row.serial },
  {
    key: "bill",
    header: "Bill number",
    cell: (row) => (
      <>
        <strong>{row.bills.map(billNoText).join(", ")}</strong>
        {row.bill_count > 1 ? <div className="flow-muted">{row.bill_count} bills</div> : null}
        <div className="flow-muted">
          {row.bill_count > 1 && row.last_bill_at && row.last_bill_at !== row.bill_at
            ? `${formatDateTime(row.bill_at, { hour24: true })} – ${row.last_bill_at.slice(11)}`
            : formatDateTime(row.bill_at || row.bill_date, { hour24: true })}
        </div>
        {row.document === "credit_note" ? (
          <div className="flow-muted">Credit note for {dash(row.original_bill_no)}</div>
        ) : null}
      </>
    ),
  },
  {
    key: "patient",
    header: "Patient",
    cell: (row) => (
      <>
        <strong>{row.patient.name}</strong>
        <div className="flow-muted">{dash(row.patient.file_no)}</div>
        <div className="flow-muted">
          {[ageSex(row.patient), row.patient.phone].filter(Boolean).join(" · ") || "—"}
        </div>
        {row.patient.address ? (
          <div className="flow-muted audit-address" title={row.patient.address}>
            {row.patient.address}
          </div>
        ) : null}
      </>
    ),
  },
  ...MONEY_PARTS.filter((part) => !part.totalsOnly).map((part) => ({
    key: part.key,
    header: part.label,
    className: NUM,
    cell: (row) => <MoneyCell row={row} part={part} />,
  })),
  {
    key: "status",
    header: "Status",
    cell: (row) => (
      <>
        <div className="audit-pills">
          {row.payment_state && row.payment_state !== "not_applicable" ? (
            <AuditPill tone={PAYMENT_TONE[row.payment_state]}>
              {labelOf(AUDIT_PAYMENT_STATES, row.payment_state)}
            </AuditPill>
          ) : null}
          {[...new Set(row.bills.map((bill) => bill.status))].map((status) => (
            <AuditPill key={status} tone={STATUS_TONE[status]}>
              {labelOf(AUDIT_STATUSES, status)}
            </AuditPill>
          ))}
          {row.pay_later ? <AuditPill tone="muted">Pay later</AuditPill> : null}
        </div>
        {row.payment_modes.length ? (
          <div className="flow-muted">
            {row.payment_modes.map((m) => labelOf(AUDIT_PAYMENT_MODES, m)).join(", ")}
          </div>
        ) : null}
      </>
    ),
  },
  {
    key: "type",
    header: "Type and department",
    cell: (row) => (
      <>
        {labelOf(AUDIT_BILL_KINDS, row.bill_kind)}
        <div className="flow-muted">{dash(row.departments)}</div>
      </>
    ),
  },
  {
    key: "doctor",
    header: "Doctor",
    cell: (row) => (
      <>
        {dash(row.consultant)}
        {row.referred_by ? <div className="flow-muted">Referred by {row.referred_by}</div> : null}
      </>
    ),
  },
  {
    key: "category",
    header: "Category and payer",
    cell: (row) => (
      <>
        {dash(row.category_label)}
        {row.payer_name ? <div className="flow-muted">{row.payer_name}</div> : null}
        {row.claim_status && row.claim_status !== "none" && row.amounts ? (
          <div className="flow-muted">
            {labelOf(AUDIT_CLAIM_STATUSES, row.claim_status)} · {fromPaise(row.amounts.claim)}
          </div>
        ) : null}
        {row.discount_reason ? (
          <div className="flow-muted">Discount: {row.discount_reason}</div>
        ) : null}
      </>
    ),
  },
  {
    key: "recorded",
    header: "Recorded by",
    cell: (row) =>
      row.bill_id ? (
        <>
          <div>Created: {dash(row.created_by)}</div>
          <div className="flow-muted">Finalised: {dash(row.finalised_by)}</div>
          <div className="flow-muted">Updated: {dash(row.updated_by)}</div>
          {row.cancelled_by ? (
            <div className="flow-muted">
              Cancelled: {dash(row.cancelled_by)} ·{" "}
              {dash(formatDateTime(row.cancelled_at, { hour24: true }))}
              {row.cancel_reason ? ` — ${row.cancel_reason}` : ""}
            </div>
          ) : null}
        </>
      ) : (
        "—"
      ),
  },
  {
    key: "actions",
    header: "Actions",
    label: "",
    pinnable: false,
    className: "bill-items__actions",
    headClassName: "bill-items__actions-head",
    cell: (row) => <BillActions row={row} />,
  },
];

const ITEM_COLUMNS = [
  {
    key: "item",
    header: "Item",
    cell: (row) => (
      <>
        <strong>{row.item}</strong>
        <div className="flow-muted">{dash(row.item_code)}</div>
      </>
    ),
  },
  {
    key: "bill",
    header: "Bill",
    cell: (row) => (
      <>
        <span className="audit-nowrap">{row.bill_no || "Draft"}</span>
        <div className="flow-muted">{formatDateTime(row.bill_at, { hour24: true })}</div>
      </>
    ),
  },
  {
    key: "patient",
    header: "Patient",
    cell: (row) => (
      <>
        {row.patient.name}
        <div className="flow-muted">{dash(row.patient.file_no)}</div>
      </>
    ),
  },
  {
    key: "department",
    header: "Department",
    cell: (row) => (
      <>
        {dash(row.group_name || row.group)}
        <div className="flow-muted">{dash(row.subgroup_name || row.subgroup)}</div>
      </>
    ),
  },
  {
    key: "type",
    header: "Type and source",
    cell: (row) => (
      <>
        {labelOf(AUDIT_ITEM_KINDS, row.kind)}
        <div className="flow-muted">{labelOf(AUDIT_LINE_SOURCES, row.source)}</div>
      </>
    ),
  },
  { key: "doctor", header: "Doctor", cell: (row) => dash(row.doctor) },
  { key: "qty", header: "Qty", className: NUM, cell: (row) => row.quantity },
  { key: "rate", header: "Rate", className: NUM, cell: (row) => fromPaise(row.amounts.rate) },
  { key: "gross", header: "Gross", className: NUM, cell: (row) => fromPaise(row.amounts.gross) },
  {
    key: "discount",
    header: "Discount",
    className: NUM,
    cell: (row) => {
      const percent = percentOf(row.amounts.discount, row.amounts.gross);
      return (
        <>
          {fromPaise(row.amounts.discount)}
          {percent ? <div className="audit-pct">{percent} off</div> : null}
        </>
      );
    },
  },
  { key: "tax", header: "Tax", className: NUM, cell: (row) => fromPaise(row.amounts.tax) },
  {
    key: "payable",
    header: "Payable",
    className: NUM,
    cell: (row) => <strong>{fromPaise(row.amounts.payable)}</strong>,
  },
  {
    key: "status",
    header: "Status",
    cell: (row) => (
      <div className="audit-pills">
        <AuditPill tone={STATUS_TONE[row.status]}>{labelOf(AUDIT_STATUSES, row.status)}</AuditPill>
        {row.document === "credit_note" ? <AuditPill tone="muted">Credit note</AuditPill> : null}
      </div>
    ),
  },
  {
    key: "actions",
    header: "Actions",
    label: "",
    pinnable: false,
    className: "bill-items__actions",
    headClassName: "bill-items__actions-head",
    cell: (row) => <ViewBill billId={row.bill_id} billNo={row.bill_no} />,
  },
];

export function BillsTable({ rows, first }) {
  const numbered = rows.map((row, index) => ({ ...row, serial: first + index }));
  return (
    <PinnableTable
      ariaLabel="Bills"
      className="audit-table"
      columns={BILL_COLUMNS}
      rows={numbered}
      rowKey={(row) => row.row_key}
      storageKey="gini.billingAudit.pins.bills.v2"
      defaultPinned={["serial", "bill", "patient"]}
    />
  );
}

export function ItemsTable({ rows }) {
  return (
    <PinnableTable
      ariaLabel="Bill items"
      className="audit-table"
      columns={ITEM_COLUMNS}
      rows={rows}
      rowKey={(row) => row.line_id}
      storageKey="gini.billingAudit.pins.items"
      defaultPinned={["item", "bill"]}
    />
  );
}

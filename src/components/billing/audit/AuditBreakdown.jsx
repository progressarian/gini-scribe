import { Building2, Undo2, Wallet } from "lucide-react";
import { DEPOSIT_MODE, HEALTHRAY_MODE } from "../../../../shared/billingVocab";
import { fromPaise } from "../format";
import AmountList from "./AmountList";

const REFUND_LABEL = {
  [DEPOSIT_MODE]: "Kept as patient deposit",
  [HEALTHRAY_MODE]: "Refunded in HealthRay (mode not recorded)",
};

const counted = (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`;

const collectedRows = (modes) =>
  modes
    .filter((mode) => mode.collected > 0)
    .map((mode) => ({
      key: mode.mode,
      label: mode.mode === DEPOSIT_MODE ? "Paid from patient deposit" : mode.label,
      meta: counted(mode.payments, "payment"),
      amount: mode.collected,
    }));

const refundRows = (modes) =>
  modes
    .filter((mode) => mode.refunded > 0)
    .sort((a, b) => b.refunded - a.refunded)
    .map((mode) => ({
      key: mode.mode,
      label: REFUND_LABEL[mode.mode] ?? mode.label,
      meta: counted(mode.refunds, "refund"),
      amount: mode.refunded,
    }));

const groupRows = (groups) =>
  groups.map((group) => ({
    key: group.code ?? "none",
    label: group.name ?? "No department",
    meta: `${counted(group.items, "item")} · ${counted(group.bills, "bill")}`,
    amount: group.payable,
  }));

const sumOf = (rows) => rows.reduce((sum, row) => sum + row.amount, 0);

function Refunds({ rows, creditNotes }) {
  const total = sumOf(rows);
  const paidBack = sumOf(rows.filter((row) => row.key !== DEPOSIT_MODE));
  return (
    <AmountList
      icon={Undo2}
      tone="results"
      title="Refunds"
      testId="audit-refunds"
      rows={rows}
      note={
        <>
          <strong>{fromPaise(total)}</strong> refunded
          {creditNotes > 0 ? ` on ${counted(creditNotes, "credit note")}` : ""}
          {paidBack !== total ? ` · ${fromPaise(paidBack)} paid back to patients` : ""}
        </>
      }
    />
  );
}

export default function AuditBreakdown({ view, totals }) {
  const modes = totals.modes ?? [];
  const refunds = view === "bills" ? refundRows(modes) : [];
  const groups = view === "items" ? groupRows(totals.groups ?? []) : [];
  return (
    <div className="audit-breakdown">
      <AmountList
        icon={Wallet}
        tone="reported"
        title="Collected by payment mode"
        testId="audit-modes"
        rows={collectedRows(modes)}
        note={
          view === "items"
            ? "Payments on the bills that contain these items"
            : "Payments on the bills in this report"
        }
        empty="No payments recorded on these bills."
      />
      {refunds.length ? <Refunds rows={refunds} creditNotes={totals.credit_notes} /> : null}
      {groups.length ? (
        <AmountList
          icon={Building2}
          tone="received"
          title="Amount by department"
          testId="audit-groups"
          rows={groups}
          note={
            <>
              Total <strong>{fromPaise(totals.payable)}</strong> payable ·{" "}
              {counted(totals.items, "item")} on {counted(totals.bills, "bill")}
            </>
          }
        />
      ) : null}
    </div>
  );
}

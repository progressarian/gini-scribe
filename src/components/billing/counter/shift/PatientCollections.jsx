import { Fragment, useId, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import {
  DEPOSITS_HINT,
  DUE_HINT,
  DUE_LABEL,
  FROM_DEPOSIT_HINT,
  PAY_LATER_CREDIT_HINT,
  PAY_LATER_CREDIT_LABEL,
  PAY_LATER_RECEIVED_HINT,
  PAY_LATER_RECEIVED_LABEL,
} from "../../../../../shared/billingVocab.js";
import Pagination from "../../../ui/Pagination";
import { count, fullDayLabel, money, negativeMoney } from "../../dashboard/dashboardText";
import BillLink from "./BillLink";
import PatientBreakdown from "./PatientBreakdown";
import TableLoading from "../../../ui/TableLoading";

const amount = (value) => (value ? money(value) : "—");

function BillsCell({ row }) {
  const deposit = row.receipts.some((receipt) => !receipt.bill_id);
  if (!row.bills.length && !deposit) return "—";
  return (
    <div className="shc-bills">
      {row.bills.map((bill) => (
        <BillLink key={bill.id} bill={bill} />
      ))}
      {deposit ? <span>Deposit</span> : null}
      {row.has_pharmacy ? <span className="badge b-pu">Pharmacy</span> : null}
    </div>
  );
}

function MoneyCells({ row, showNeft }) {
  return (
    <>
      <td className="bc-shift__num">{amount(row.cash)}</td>
      <td className="bc-shift__num">{amount(row.card)}</td>
      <td className="bc-shift__num">{amount(row.upi)}</td>
      {showNeft ? <td className="bc-shift__num">{amount(row.neft)}</td> : null}
      <td className="bc-shift__num">{row.refunded ? negativeMoney(row.refunded) : "—"}</td>
      <td className="bc-shift__num shc-net">{money(row.net)}</td>
      <td className="bc-shift__num">{amount(row.pay_later_received)}</td>
      <td className="bc-shift__num">{amount(row.pay_later_credit)}</td>
      <td className="bc-shift__num">{amount(row.due)}</td>
      <td className="bc-shift__num">{amount(row.deposits_taken)}</td>
      <td className="bc-shift__num">{amount(row.from_deposit)}</td>
    </>
  );
}

function Empty({ filtered, onClear }) {
  return (
    <div className="shc-empty">
      <strong>
        {filtered
          ? "No patients match these filters"
          : "No payments or pay later bills in these dates"}
      </strong>
      <span>
        {filtered
          ? "Try another name, receipt or method."
          : "Payments appear here as soon as they are taken at the counter."}
      </span>
      {filtered ? (
        <button type="button" className="st-btn" onClick={onClear}>
          Clear search and method
        </button>
      ) : null}
    </div>
  );
}

export default function PatientCollections({ data, filters, onPage, onClear, busy }) {
  const baseId = useId();
  const [openKeys, setOpenKeys] = useState(() => new Set());
  const { rows, totals, total, page, page_size: pageSize } = data.patients;
  const showNeft = totals.neft > 0;
  const showDay = data.filters.from !== data.filters.to;
  const showStaff = data.sees_all;
  const columns = 12 + Number(showNeft) + Number(showStaff);

  const toggle = (key) =>
    setOpenKeys((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <section className="bc-card" aria-labelledby={`${baseId}-title`} aria-busy={busy}>
      <h3 className="bc-card__title" id={`${baseId}-title`}>
        Patients <span className="shc-count">{count(total)}</span>
      </h3>
      {!total ? (
        <Empty filtered={Boolean(filters.q || filters.kind)} onClear={onClear} />
      ) : (
        <div className="ltablewrap">
          <TableLoading loading={busy} />
          <table className="ltable shc-table shc-patients" aria-label="Patient collections">
            <thead>
              <tr>
                <th scope="col">Patient</th>
                <th scope="col">Bills</th>
                <th scope="col" className="bc-shift__num">
                  Cash
                </th>
                <th scope="col" className="bc-shift__num">
                  Card
                </th>
                <th scope="col" className="bc-shift__num">
                  UPI
                </th>
                {showNeft ? (
                  <th scope="col" className="bc-shift__num">
                    NEFT / Cheque
                  </th>
                ) : null}
                <th scope="col" className="bc-shift__num">
                  Refund
                </th>
                <th scope="col" className="bc-shift__num">
                  Net
                </th>
                <th scope="col" className="bc-shift__num" title={PAY_LATER_RECEIVED_HINT}>
                  {PAY_LATER_RECEIVED_LABEL}
                </th>
                <th scope="col" className="bc-shift__num" title={PAY_LATER_CREDIT_HINT}>
                  {PAY_LATER_CREDIT_LABEL}
                </th>
                <th scope="col" className="bc-shift__num" title={DUE_HINT}>
                  {DUE_LABEL}
                </th>
                <th scope="col" className="bc-shift__num" title={DEPOSITS_HINT}>
                  Deposit taken
                </th>
                <th scope="col" className="bc-shift__num" title={FROM_DEPOSIT_HINT}>
                  Paid from deposit
                </th>
                {showStaff ? <th scope="col">Taken by</th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const open = openKeys.has(row.key);
                const name = row.name ?? "Patient not recorded";
                const detailId = `${baseId}-${row.key}`;
                const Icon = open ? ChevronDown : ChevronRight;
                return (
                  <Fragment key={row.key}>
                    <tr className={open ? "shc-row--open" : undefined}>
                      <td>
                        <button
                          type="button"
                          className="shc-toggle"
                          aria-expanded={open}
                          aria-controls={open ? detailId : undefined}
                          aria-label={`${open ? "Hide" : "Show"} payments of ${name}`}
                          onClick={() => toggle(row.key)}
                        >
                          <Icon size={14} aria-hidden="true" />
                          <span>
                            <span className="shc-name">{name}</span>
                            <span className="shc-sub">
                              {[
                                row.file_no,
                                showDay ? fullDayLabel(row.day) : null,
                                row.kept_as_deposit
                                  ? `${money(row.kept_as_deposit)} kept as deposit`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          </span>
                        </button>
                      </td>
                      <td className="shc-wrap">
                        <BillsCell row={row} />
                      </td>
                      <MoneyCells row={row} showNeft={showNeft} />
                      {showStaff ? <td>{row.taken_by.join(", ") || "—"}</td> : null}
                    </tr>
                    {open ? (
                      <tr className="shc-row--detail" id={detailId}>
                        <td colSpan={columns}>
                          <PatientBreakdown row={row} />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={2}>
                  {filters.q || filters.kind ? "Total of these patients" : "Total"}
                  {total > pageSize ? " (all pages)" : ""}
                </th>
                <MoneyCells row={totals} showNeft={showNeft} />
                {showStaff ? <td /> : null}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <Pagination
        page={page}
        pageSize={pageSize}
        total={total}
        onChange={onPage}
        disabled={busy}
        unit="patients"
      />
    </section>
  );
}

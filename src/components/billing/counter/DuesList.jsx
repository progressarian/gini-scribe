import { useState } from "react";
import useDebounced from "../../../hooks/useDebounced";
import SearchBox from "../../ui/SearchBox";
import LoadingRows from "../../giniflow/LoadingRows";
import { useDeskDues } from "../../../queries/hooks/useBilling";
import { errorOf, fromPaise } from "../format";
import { dueAgeText } from "./lineText";
import "./shift/shift.css";
import { formatDate } from "../../../../shared/dateFormat.js";
import TableLoading from "../../ui/TableLoading";

const LISTS = [
  { show: "due", label: "Due", none: "No unpaid bills are waiting to be finalised." },
  { show: "pay_later", label: "Pay later credit", none: "No pay later credit is open." },
];

const SCOPES = [
  { all: false, label: "Today" },
  { all: true, label: "All days" },
];

function Pills({ label, options, isOn, onPick }) {
  return (
    <div className="shc-pills" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.label}
          type="button"
          className="shc-pill"
          aria-pressed={isOn(option)}
          onClick={() => onPick(option)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export default function DuesList({ onTakePayment }) {
  const [list, setList] = useState(LISTS[0]);
  const [all, setAll] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDebounced(search, 300);
  const { data, isLoading, isFetching, error } = useDeskDues({ all, q, show: list.show });
  const title = `${list.label} ${all ? "on all days" : "today"}`;
  const rows = data?.rows || [];
  const count = data?.totals.bills ?? 0;

  return (
    <section className="bc-card" aria-label="Dues">
      <h3 className="bc-card__title">{title}</h3>
      <div className="shc-filters__row bc-stack">
        <Pills
          label="Which list"
          options={LISTS}
          isOn={(option) => option.show === list.show}
          onPick={setList}
        />
        <Pills
          label="Which days"
          options={SCOPES}
          isOn={(option) => option.all === all}
          onPick={(option) => setAll(option.all)}
        />
        <SearchBox
          alwaysOpen
          value={search}
          onChange={setSearch}
          label="Search dues"
          placeholder="Search by patient name, UHID, phone or bill"
        />
      </div>
      {data && (
        <p className="bc-head__meta" aria-live="polite" data-testid="dues-today-total">
          {count === 1 ? "1 bill" : `${count} bills`} · {fromPaise(data.totals.outstanding)}{" "}
          {list.show === "due" ? "due" : "on credit"}
          {all ? "" : " today"}
          {data.more ? " · showing the oldest, search to find others" : ""}
        </p>
      )}
      {isLoading && <LoadingRows label="Loading the dues…" type="list" rows={4} />}
      {error && <div className="bc-err">{errorOf(error, "The dues could not be read")}</div>}
      {!isLoading && !error && !rows.length && (
        <div className="empty-note">{q.trim() ? "No bills match this search." : list.none}</div>
      )}
      {!!rows.length && (
        <div className="ltablewrap bc-stack">
          <TableLoading loading={isFetching} />
          <table className="ltable" aria-label={title}>
            <thead>
              <tr>
                <th>Patient</th>
                <th>Bill</th>
                <th>Date</th>
                <th>Waiting</th>
                <th>Patient pays</th>
                <th>Paid</th>
                <th>Outstanding</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.bill_id}>
                  <td data-label="Patient">
                    {row.patient.name}
                    <span className="bc-head__meta"> · {row.patient.file_no || "—"}</span>
                  </td>
                  <td data-label="Bill">
                    {row.bill_no ?? "Not finalised"}
                    {row.pay_later && row.status === "final" && (
                      <span className="bc-chip bc-chip--auto">Pay later</span>
                    )}
                  </td>
                  <td data-label="Date">{formatDate(row.bill_date)}</td>
                  <td data-label="Waiting">{dueAgeText(row.days)}</td>
                  <td data-label="Patient pays">
                    {fromPaise(Math.max(0, row.payable - row.credited))}
                    {row.credited > 0 && (
                      <span className="bc-head__meta"> · {fromPaise(row.credited)} credited</span>
                    )}
                  </td>
                  <td data-label="Paid">{fromPaise(row.paid - row.refunded)}</td>
                  <td data-label="Outstanding">{fromPaise(row.outstanding)}</td>
                  <td data-label="" className="bc-cell-actions">
                    <button
                      type="button"
                      className="st-btn st-btn-grn"
                      aria-label={`Take payment on bill ${row.bill_no ?? `of ${row.patient.name}`}`}
                      onClick={() => onTakePayment(row)}
                    >
                      Take payment
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

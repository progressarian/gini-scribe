import { useId, useState } from "react";
import { ArrowLeft, Plus, ReceiptText } from "lucide-react";
import useDebounced from "../../../hooks/useDebounced";
import { useDepositHolders } from "../../../queries/hooks/useBilling";
import Shimmer from "../../Shimmer";
import Pagination from "../../ui/Pagination";
import SearchBox from "../../ui/SearchBox";
import { errorOf, fromPaise } from "../format";
import { when } from "../importText";
import DepositPanel from "./DepositPanel";
import DepositTotals from "./DepositTotals";
import PatientPicker, { idLine } from "./PatientPicker";
import TableLoading from "../../ui/TableLoading";
import "./shift/shift.css";
import "./deposits.css";

function HoldersTable({ rows, onView, onOpenBill }) {
  return (
    <div className="ltablewrap bc-stack">
      <table className="ltable shc-table bc-deposits__table" aria-label="Patients with a deposit">
        <thead>
          <tr>
            <th scope="col">Patient</th>
            <th scope="col" className="bc-deposits__num">
              Balance
            </th>
            <th scope="col" className="bc-deposits__num">
              Held for pay back
            </th>
            <th scope="col" className="bc-deposits__num">
              Free to use
            </th>
            <th scope="col">Last changed</th>
            <th scope="col">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.patient.id}>
              <td data-label="Patient">
                <span className="shc-name">{row.patient.name}</span>
                <span className="shc-sub">{idLine(row.patient) || "No file number"}</span>
              </td>
              <td data-label="Balance" className="bc-deposits__num">
                {fromPaise(row.balance)}
              </td>
              <td data-label="Held for pay back" className="bc-deposits__num">
                {row.held ? fromPaise(row.held) : "—"}
              </td>
              <td data-label="Free to use" className="bc-deposits__num shc-net">
                {fromPaise(row.available)}
              </td>
              <td data-label="Last changed">{when(row.last_changed)}</td>
              <td data-label="Actions" className="bc-cell-actions">
                <button
                  type="button"
                  className="st-btn shc-download"
                  aria-label={`View deposit of ${row.patient.name}`}
                  onClick={() => onView(row.patient)}
                >
                  View deposit
                </button>{" "}
                <button
                  type="button"
                  className="st-btn st-btn-g"
                  aria-label={`Open bill of ${row.patient.name}`}
                  onClick={() => onOpenBill(row.patient)}
                >
                  Open bill
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Empty({ q, onClear, onAdd }) {
  return (
    <div className="shc-empty">
      <strong>
        {q ? "No patient with a deposit matches this search" : "No patient has a deposit now"}
      </strong>
      <span>
        {q ? "Try another name, UHID or phone." : "Take one and the patient is listed here."}
      </span>
      <button type="button" className="st-btn shc-download" onClick={q ? onClear : onAdd}>
        {q ? "Clear search" : "Add deposit"}
      </button>
    </div>
  );
}

function OnePatient({ patient, onBack, onOpenBill }) {
  return (
    <section className="shc" aria-label={`Deposit of ${patient.name}`}>
      <div>
        <button type="button" className="st-btn shc-download" onClick={onBack}>
          <ArrowLeft size={14} aria-hidden="true" /> All deposits
        </button>
      </div>
      <DepositPanel
        standalone
        open
        patientId={patient.id}
        patientName={patient.name}
        patientFileNo={patient.file_no}
        header={
          <header className="shc-head">
            <div>
              <h2 className="shc-head__title">{patient.name}</h2>
              <p className="shc-head__sub">{idLine(patient) || "No file number"}</p>
            </div>
            <button
              type="button"
              className="st-btn shc-download"
              onClick={() => onOpenBill(patient)}
            >
              <ReceiptText size={14} aria-hidden="true" /> Open bill
            </button>
          </header>
        }
      />
    </section>
  );
}

export default function DepositsBoard({ onOpenPatient }) {
  const pickerId = useId();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [patient, setPatient] = useState(null);
  const q = useDebounced(search, 300).trim();
  const { data, isLoading, isFetching, isPlaceholderData, error, refetch } = useDepositHolders({
    q,
    page,
  });
  const openBill = (chosen) => onOpenPatient(chosen.id);

  if (patient) {
    return <OnePatient patient={patient} onBack={() => setPatient(null)} onOpenBill={openBill} />;
  }

  const view = (chosen) => {
    setAdding(false);
    setPatient(chosen);
  };
  const totals = data?.totals;

  const clear = () => {
    setSearch("");
    setPage(1);
  };

  return (
    <section className="shc" aria-label="Deposits">
      <div className="bc-card">
        <header className="shc-head">
          <div>
            <h2 className="shc-head__title">Deposits</h2>
            <p className="shc-head__sub">Money patients have paid in advance or kept as credit</p>
          </div>
          <button
            type="button"
            className="st-btn st-btn-grn dep-add"
            aria-expanded={adding}
            onClick={() => setAdding((was) => !was)}
          >
            <Plus size={14} aria-hidden="true" /> Add deposit
          </button>
        </header>
        {adding && (
          <div className="dep-picker">
            <PatientPicker id={pickerId} onPick={view} />
          </div>
        )}
        <div className="shc-search">
          <SearchBox
            alwaysOpen
            value={search}
            onChange={(text) => {
              setSearch(text);
              setPage(1);
            }}
            label="Search deposits"
            placeholder="Search by patient name, UHID or phone"
          />
        </div>
        {totals && <DepositTotals label="Deposit totals" {...totals} />}
        {isLoading && <Shimmer type="stats" count={4} />}
        {error && (
          <div className="bc-err" role="alert">
            {errorOf(error, "The deposits could not be loaded")}{" "}
            <button type="button" className="bc-linkbtn" onClick={() => refetch()}>
              Try again
            </button>
          </div>
        )}
      </div>
      {data && (
        <section
          className="bc-card"
          aria-labelledby={`${pickerId}-holders`}
          aria-busy={isPlaceholderData}
        >
          <h3 className="bc-card__title" id={`${pickerId}-holders`}>
            Patients <span className="shc-count">{totals.patients.toLocaleString("en-IN")}</span>
          </h3>
          <TableLoading loading={isFetching} />
          {totals.patients ? (
            <HoldersTable rows={data.rows} onView={view} onOpenBill={openBill} />
          ) : (
            <Empty q={q} onClear={clear} onAdd={() => setAdding(true)} />
          )}
          {totals.patients > data.page_size && (
            <Pagination
              page={page}
              pageSize={data.page_size}
              total={totals.patients}
              onChange={setPage}
              disabled={isPlaceholderData}
              unit="patients"
            />
          )}
        </section>
      )}
    </section>
  );
}

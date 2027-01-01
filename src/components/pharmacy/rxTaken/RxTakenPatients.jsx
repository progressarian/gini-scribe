import { ClipboardList } from "lucide-react";
import Pagination from "../../ui/Pagination";
import CardTitle from "../CardTitle";
import { SelectInput, optionsOf } from "../Fields";
import { ListEmpty, ListFailed, ListLoading } from "../ListStates";
import PillGroup from "../Pills";
import { inr, showDate } from "../format";
import { useRxTakenPatients } from "../../../queries/hooks/usePharmacyReports";
import { RX_PATIENT_TYPE_LABEL, RX_TAKEN_LABEL } from "../../../../shared/pharmacyVocab";
import { errorText } from "./rxTakenText";
import TableLoading from "../../ui/TableLoading";

const RESULTS = [
  { key: "all", label: "All" },
  ...Object.entries(RX_TAKEN_LABEL).map(([key, label]) => ({ key, label })),
];
const RESULT_BADGE = { taken: "ok", not_taken: "out", waiting: "review" };

function PatientTable({ rows }) {
  return (
    <div className="fset__scroll">
      <table className="flow-table phs-table" aria-label="Patients prescribed">
        <thead>
          <tr>
            <th>Patient</th>
            <th>Date</th>
            <th>Doctor</th>
            <th>Patient type</th>
            <th>Result</th>
            <th>Reason not taken</th>
            <th className="phs-num">Medicines billed</th>
            <th className="phs-num">Billed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.patient_id}:${row.day}`}>
              <td data-label="Patient">
                <span className="phs-item">{row.patient_name}</span>
                <span className="phs-meta">
                  {[row.file_no, row.phone].filter(Boolean).join(" · ")}
                </span>
              </td>
              <td data-label="Date">{showDate(row.day)}</td>
              <td data-label="Doctor">{row.doctor_name || "Not recorded"}</td>
              <td data-label="Patient type">
                {RX_PATIENT_TYPE_LABEL[row.patient_type]}
                <span className="phs-meta">Visit {row.visit_no}</span>
              </td>
              <td data-label="Result">
                <span className={`bill-status phs-badge phs-badge--${RESULT_BADGE[row.result]}`}>
                  {RX_TAKEN_LABEL[row.result]}
                </span>
              </td>
              <td data-label="Reason not taken">{row.reason ?? "—"}</td>
              <td data-label="Medicines billed" className="phs-num">
                {row.medicines_billed}
                <span className="phs-meta">{row.medicines} prescribed</span>
              </td>
              <td data-label="Billed" className="phs-num">
                {row.billed ? inr(row.amount) : "No bill"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function RxTakenPatients({ list, enabled }) {
  const { filters, result, setResult, patientType, setPatientType, page, setPage } = list;
  const { pageSize, setPageSize, search, setSearch, clearFilters } = list;
  const narrowed = Boolean(filters.result || filters.patient_type || filters.q);
  const patients = useRxTakenPatients(
    { ...filters, limit: pageSize, offset: (page - 1) * pageSize },
    { enabled },
  );
  const rows = patients.data?.rows ?? [];

  return (
    <section className="flow-card" aria-labelledby="prt-list-title">
      <div className="fset__cardhead">
        <CardTitle icon={ClipboardList} id="prt-list-title">
          Patients
        </CardTitle>
        <span className="fset__count">{patients.data?.total ?? 0}</span>
      </div>
      <div className="phs-filters">
        <input
          type="search"
          className="jb-assign phs-search"
          aria-label="Search patients"
          placeholder="Search by patient name, file no or phone"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <PillGroup label="Result" value={result} options={RESULTS} onChange={setResult} />
        <SelectInput
          className="prt-type"
          value={patientType}
          onChange={setPatientType}
          options={[{ value: "", label: "New and existing" }, ...optionsOf(RX_PATIENT_TYPE_LABEL)]}
          ariaLabel="Patient type"
        />
      </div>
      {patients.isError ? (
        <ListFailed onRetry={patients.refetch}>
          {errorText(patients, "Unable to load the patients. Please try again.")}
        </ListFailed>
      ) : !patients.data ? (
        <ListLoading>Loading the patients…</ListLoading>
      ) : !rows.length ? (
        <ListEmpty action={narrowed ? { label: "Clear filters", onClick: clearFilters } : null}>
          {narrowed
            ? "No prescriptions match these filters."
            : "No prescriptions were written in this period."}
        </ListEmpty>
      ) : (
        <>
          <TableLoading loading={patients.isFetching} />
          <PatientTable rows={rows} />
          <Pagination
            page={page}
            pageSize={pageSize}
            total={patients.data.total}
            onChange={setPage}
            onPageSizeChange={setPageSize}
            disabled={patients.isFetching}
            unit="prescriptions"
          />
        </>
      )}
    </section>
  );
}

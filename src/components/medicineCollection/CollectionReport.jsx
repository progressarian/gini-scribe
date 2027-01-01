import { useState } from "react";
import { FileBarChart, History, PackageX, SearchX } from "lucide-react";
import LoadFailed from "../billing/reportView/LoadFailed";
import { istToday } from "../billing/counter/CounterDate";
import DatePicker from "../DatePicker";
import Ico from "../giniflow/Ico";
import LoadingRows from "../giniflow/LoadingRows";
import LabSection, { LabEmpty } from "../giniflow/lab/LabSection";
import StatusTag from "../medicineRequests/StatusTag";
import { stateIn } from "../medicineRequests/requestStates";
import Dropdown from "../ui/Dropdown";
import Pagination from "../ui/Pagination";
import SearchBox from "../ui/SearchBox";
import useDebounced from "../../hooks/useDebounced";
import { useCollectionReport, useNotCollected } from "../../queries/hooks/useMedicineCollection";
import CollectionHistoryDialog from "./CollectionHistoryDialog";
import { dayText } from "./dayText";
import { REASONS, ROLLUPS, reasonText } from "./collectionStates";
import { doctorLabel } from "../../../shared/labOnly.js";
import TableLoading from "../ui/TableLoading";

const REPORT_DAYS = 7;
const DATE_STYLE = {
  height: 32,
  padding: "0 10px 0 32px",
  borderColor: "var(--bd2)",
  borderRadius: 8,
  fontSize: 12,
  fontWeight: 600,
};
const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "all", label: "All collected" },
  { value: "partial", label: "Partial" },
  { value: "none", label: "None collected" },
];

const daysBefore = (day, count) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - count);
  return date.toISOString().slice(0, 10);
};

function PatientCell({ name, fileNo }) {
  return (
    <td>
      <strong className="mcol-cell">{name}</strong>
      {fileNo ? <small className="mcol-cell-sub">{fileNo}</small> : null}
    </td>
  );
}

function SummaryTable({ rows, onHistory }) {
  return (
    <table className="brpt-table">
      <thead>
        <tr>
          <th scope="col">Patient</th>
          <th scope="col">Date</th>
          <th scope="col">Doctor</th>
          <th scope="col">Collected</th>
          <th scope="col">Status</th>
          <th scope="col">
            <span className="lab-sr">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={`${row.patient_id}-${row.collected_date}-${row.doctor_name}`}>
            <PatientCell name={row.patient_name} fileNo={row.file_no} />
            <td>{dayText(row.collected_date)}</td>
            <td>{doctorLabel(row.doctor_name) || "—"}</td>
            <td>
              {row.given} of {row.lines}
              {row.not_given ? (
                <small className="mcol-cell-sub">{row.not_given} not given</small>
              ) : null}
            </td>
            <td>
              <StatusTag state={stateIn(ROLLUPS, row.status, "pending")} />
            </td>
            <td className="mcol-cell-act">
              <button
                type="button"
                className="mreq-btn"
                aria-label={`Collection history of ${row.patient_name}`}
                onClick={() => onHistory(row)}
              >
                <Ico as={History} size={13} /> History
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function NotCollectedTable({ rows }) {
  return (
    <table className="brpt-table">
      <thead>
        <tr>
          <th scope="col">Patient</th>
          <th scope="col">Medicine</th>
          <th scope="col">Date</th>
          <th scope="col">Reason</th>
          <th scope="col">Phone</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id}>
            <PatientCell name={row.patient_name} fileNo={row.file_no} />
            <td>{row.pharmacy_match || row.medicine}</td>
            <td>{dayText(row.collected_date)}</td>
            <td>
              <StatusTag
                state={{
                  label: reasonText(row.reason),
                  tone: REASONS.some(({ value }) => value === row.reason) ? "red" : "muted",
                }}
              />
            </td>
            <td>{row.phone || "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function CollectionReport({ view }) {
  const today = istToday();
  const [filters, setFilters] = useState({
    from: daysBefore(today, REPORT_DAYS),
    to: today,
    status: "",
  });
  const [doctorText, setDoctorText] = useState("");
  const doctor = useDebounced(doctorText.trim(), 300);
  const [paging, setPaging] = useState({ page: 1, limit: 25 });
  const [historyOf, setHistoryOf] = useState(null);
  const summary = view === "report";

  const [shownFor, setShownFor] = useState({ view, doctor });
  if (shownFor.view !== view || shownFor.doctor !== doctor) {
    setShownFor({ view, doctor });
    setPaging((p) => ({ ...p, page: 1 }));
  }

  const { from, to, status } = filters;
  const report = useCollectionReport({ from, to, doctor, status, ...paging }, summary);
  const missed = useNotCollected({ from, to, ...paging }, !summary);
  const query = summary ? report : missed;
  const rows = query.data?.rows || [];

  const set = (patch) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPaging((p) => ({ ...p, page: 1 }));
  };
  const narrowed = summary && Boolean(doctor || status);

  return (
    <div className="lab-queue">
      <div className="mreq-toolbar" role="group" aria-label="Report filters">
        <div className="mreq-dates">
          <DatePicker
            value={from}
            onChange={(day) => set({ from: day })}
            maxDate={to}
            clearable={false}
            ariaLabel="From date"
            style={DATE_STYLE}
          />
          <span aria-hidden="true">to</span>
          <DatePicker
            value={to}
            onChange={(day) => set({ to: day })}
            minDate={from}
            maxDate={today}
            clearable={false}
            ariaLabel="To date"
            style={DATE_STYLE}
          />
        </div>
        {summary ? (
          <>
            <SearchBox
              value={doctorText}
              onChange={setDoctorText}
              label="Filter by doctor"
              placeholder="Doctor name"
              alwaysOpen
            />
            <Dropdown
              className="mreq-select"
              value={status}
              options={STATUS_OPTIONS}
              onChange={(next) => set({ status: next })}
              ariaLabel="Filter by collection status"
            />
          </>
        ) : null}
      </div>
      <LabSection
        className={query.isPlaceholderData ? "is-stale" : ""}
        icon={summary ? FileBarChart : PackageX}
        tone={summary ? "muted" : "red"}
        title={summary ? "Collection by patient and day" : "Medicines not collected"}
        count={query.data?.total}
      >
        {query.isLoading ? (
          <LoadingRows label="Loading the report" rows={6} />
        ) : !query.data ? (
          <LoadFailed
            title="Unable to load the report"
            error={query.error}
            onRetry={query.refetch}
          />
        ) : rows.length ? (
          <>
            <div
              className="mcol-table"
              role="region"
              tabIndex={0}
              aria-label={summary ? "Collection report" : "Medicines not collected"}
            >
              <TableLoading loading={query.isFetching} />
              {summary ? (
                <SummaryTable rows={rows} onHistory={setHistoryOf} />
              ) : (
                <NotCollectedTable rows={rows} />
              )}
            </div>
            <div className="mcol-pager">
              <Pagination
                page={paging.page}
                pageSize={paging.limit}
                total={query.data.total}
                onChange={(page) => setPaging((p) => ({ ...p, page }))}
                onPageSizeChange={(limit) => setPaging({ page: 1, limit })}
                disabled={query.isFetching}
                unit={summary ? "patient days" : "medicines"}
              />
            </div>
          </>
        ) : (
          <LabEmpty
            icon={narrowed ? SearchX : FileBarChart}
            title={
              summary
                ? "No collections recorded in these dates"
                : "Nothing was left uncollected in these dates"
            }
            action={
              narrowed
                ? {
                    label: "Clear filters",
                    onClick: () => {
                      setDoctorText("");
                      set({ status: "" });
                    },
                  }
                : null
            }
          >
            {narrowed ? "Try another doctor or status." : "Try a wider date range."}
          </LabEmpty>
        )}
      </LabSection>
      {historyOf ? (
        <CollectionHistoryDialog patient={historyOf} onClose={() => setHistoryOf(null)} />
      ) : null}
    </div>
  );
}

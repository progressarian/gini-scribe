import MachineIcon from "./MachineIcon";
import { useEffect, useId, useState } from "react";
import { Download } from "lucide-react";
import DatePicker from "../DatePicker";
import Shimmer from "../Shimmer";
import Dropdown from "../ui/Dropdown";
import FormField from "../ui/FormField";
import Pagination from "../ui/Pagination";
import SearchBox from "../ui/SearchBox";
import { errorOf } from "../billing/format";
import { saveBlob } from "../billing/importText";
import { istToday } from "../billing/counter/CounterDate";
import { rangeProblem } from "../reports/opd/opdFilters";
import { toast } from "../../stores/uiStore";
import { useMachineReport, useMachineReportExport } from "../../queries/hooks/useMachineReport";
import MachineTestPicker from "./MachineTestPicker";
import { MACHINE_REPORT_RANGES } from "./machineReportRanges";
import "./machineReport.css";
import { formatWeekdayDate } from "../../../shared/dateFormat.js";
import TableLoading from "../ui/TableLoading";

const PAGE_SIZES = [25, 50, 100];
const SEARCH_DELAY_MS = 300;
const RANGE_OPTIONS = MACHINE_REPORT_RANGES.map(({ key, label }) => ({ value: key, label }));
const DATE_STYLE = {
  height: 36,
  padding: "0 12px 0 34px",
  borderRadius: 8,
  border: "1px solid var(--bd2)",
  fontSize: 13,
  color: "var(--ink)",
};

const fmt = (n) => Number(n || 0).toLocaleString("en-IN");
const plural = (n, one, many) => (n === 1 ? one : many);
const dayLabel = (ymd) => formatWeekdayDate(ymd);

function Totals({ summary }) {
  const machines = summary.byMachine.length > 1 ? summary.byMachine : [];
  return (
    <dl className="mrep-totals" aria-label="Report totals">
      <div className="mrep-total mrep-total--main">
        <dt>{plural(summary.patients, "Patient", "Patients")}</dt>
        <dd>{fmt(summary.patients)}</dd>
      </div>
      <div className="mrep-total mrep-total--main">
        <dt>{plural(summary.tests, "Test done", "Tests done")}</dt>
        <dd>{fmt(summary.tests)}</dd>
      </div>
      {machines.map((m) => (
        <div key={m.id} className="mrep-total">
          <dt>
            <MachineIcon id={m.id} /> {m.name}
          </dt>
          <dd>{fmt(m.tests)}</dd>
        </div>
      ))}
    </dl>
  );
}

function PatientTable({ rows }) {
  return (
    <div className="mrep-tablewrap">
      <table className="mrep-table" aria-label="Patients tested">
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Patient</th>
            <th scope="col">Age / Sex</th>
            <th scope="col">Tests done</th>
            <th scope="col">Ordered by</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.patientId}-${r.date}`}>
              <td className="mrep-nowrap">{dayLabel(r.date)}</td>
              <th scope="row">
                <span className="mrep-name">{r.name}</span>
                <span className="mrep-muted">{r.fileNo || "No UHID"}</span>
              </th>
              <td className="mrep-nowrap">{[r.age, r.sex].filter(Boolean).join(" / ") || "—"}</td>
              <td>{r.tests.join(", ")}</td>
              <td>{r.orderedBy || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function MachineReportPanel({ station, label, machines }) {
  const titleId = useId();
  const today = istToday();
  const [period, setPeriod] = useState("today");
  const [custom, setCustom] = useState({ from: today, to: today });
  const [tests, setTests] = useState([]);
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(text.trim());
      setPage(1);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const preset = MACHINE_REPORT_RANGES.find((r) => r.key === period);
  const range = preset.range ? preset.range(today) : custom;
  const problem = rangeProblem(range, today);
  const filters = { ...range, machine: tests.join(","), q };
  const report = useMachineReport(station, { ...filters, page, pageSize }, { enabled: !problem });
  const download = useMachineReportExport(station);
  const data = report.data;
  const filtered = Boolean(tests.length || q);

  const change = (apply) => (value) => {
    apply(value);
    setPage(1);
  };
  const changePeriod = change((next) => {
    if (next === "custom") setCustom(range);
    setPeriod(next);
  });
  const clearFilters = () => {
    setTests([]);
    setText("");
    setQ("");
    setPage(1);
  };
  const exportFile = () =>
    download.mutate(filters, {
      onSuccess: (file) => {
        saveBlob(file);
        toast(`Downloaded ${file.fileName}`, "success");
      },
      onError: (e) => toast(errorOf(e, "Could not download the report. Try again."), "error"),
    });

  return (
    <section className="mrep" aria-labelledby={titleId}>
      <header className="mrep-head">
        <div>
          <h2 id={titleId} className="mrep-title">
            {label} report
          </h2>
          {problem ? null : (
            <p className="mrep-sub">
              Tests done{" "}
              {range.from === range.to
                ? `on ${dayLabel(range.from)}`
                : `from ${dayLabel(range.from)} to ${dayLabel(range.to)}`}
            </p>
          )}
        </div>
        <button
          type="button"
          className="st-btn st-btn-grn mrep-download"
          onClick={exportFile}
          disabled={Boolean(problem) || !data?.total || report.isFetching || download.isPending}
        >
          <Download size={14} aria-hidden="true" />
          {download.isPending ? "Preparing…" : "Download Excel"}
        </button>
      </header>

      <div className="mrep-filters">
        <FormField label="Period">
          <Dropdown
            value={period}
            options={RANGE_OPTIONS}
            onChange={changePeriod}
            ariaLabel="Period"
          />
        </FormField>
        {period === "custom" ? (
          <>
            <FormField label="From">
              <DatePicker
                value={custom.from}
                maxDate={today}
                clearable={false}
                yearNav
                style={DATE_STYLE}
                onChange={change((from) => setCustom((c) => ({ ...c, from })))}
              />
            </FormField>
            <FormField label="To">
              <DatePicker
                value={custom.to}
                maxDate={today}
                clearable={false}
                yearNav
                style={DATE_STYLE}
                onChange={change((to) => setCustom((c) => ({ ...c, to })))}
              />
            </FormField>
          </>
        ) : null}
        {machines.length > 1 ? (
          <MachineTestPicker machines={machines} selected={tests} onChange={change(setTests)} />
        ) : null}
        <SearchBox
          value={text}
          onChange={setText}
          label="Search patients"
          placeholder="Search by patient name or UHID"
          alwaysOpen
        />
        {filtered ? (
          <button type="button" className="st-btn st-btn-g" onClick={clearFilters}>
            Clear filters
          </button>
        ) : null}
      </div>

      {problem ? (
        <p className="mrep-state" role="alert">
          {problem}
        </p>
      ) : report.isError ? (
        <div className="mrep-state" role="alert">
          <p>{errorOf(report.error, "Unable to load the report. Please try again.")}</p>
          <button type="button" className="st-btn st-btn-g" onClick={() => report.refetch()}>
            Try again
          </button>
        </div>
      ) : !data ? (
        <div role="status" aria-label="Loading the report">
          <Shimmer type="table" count={5} />
        </div>
      ) : (
        <div className="mrep-body" aria-busy={report.isPlaceholderData}>
          <Totals summary={data.summary} />
          {data.total ? (
            <>
              <TableLoading loading={report.isFetching} />
              <PatientTable rows={data.rows} />
              <Pagination
                page={page}
                pageSize={pageSize}
                total={data.total}
                onChange={setPage}
                onPageSizeChange={setPageSize}
                pageSizeOptions={PAGE_SIZES}
                disabled={report.isFetching}
                unit="patient visits"
              />
            </>
          ) : (
            <div className="mrep-state">
              <p>
                {filtered
                  ? "No tests in this period match the filters."
                  : "No tests were done in this period. Choose another period to see earlier tests."}
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

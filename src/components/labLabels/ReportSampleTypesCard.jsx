import { useMemo, useState } from "react";
import SearchBox from "../ui/SearchBox";
import { toast } from "../../stores/uiStore";
import { errorOf } from "../billing/format";
import {
  useReportSampleTypes,
  useSampleTypes,
  useSetReportSampleTypes,
} from "../../queries/hooks/useLabLabels";
import "./labLabels.css";

function ReportRow({ report, types }) {
  const save = useSetReportSampleTypes();
  const [error, setError] = useState("");
  const toggle = async (typeId) => {
    const next = report.sampleTypeIds.includes(typeId)
      ? report.sampleTypeIds.filter((id) => id !== typeId)
      : [...report.sampleTypeIds, typeId];
    setError("");
    try {
      await save.mutateAsync({ reportId: report.reportId, sampleTypeIds: next });
      toast(`Saved ${report.name}`, "success");
    } catch (err) {
      setError(errorOf(err, `Could not save ${report.name}`));
    }
  };
  return (
    <tr>
      <th scope="row" className="lbl-set__report">
        {report.name}
        {report.sampleTypeIds.length === 0 ? (
          <span className="bill-status disc-status--off lbl-set__missing">No sample type</span>
        ) : null}
        {error ? (
          <span className="bill-dialog__error" role="alert">
            {error}
          </span>
        ) : null}
      </th>
      {types.map((type) => (
        <td key={type.id} className="lbl-set__cell">
          <input
            type="checkbox"
            aria-label={`${report.name}: ${type.name}`}
            checked={report.sampleTypeIds.includes(type.id)}
            disabled={save.isPending}
            onChange={() => toggle(type.id)}
          />
        </td>
      ))}
    </tr>
  );
}

export default function ReportSampleTypesCard() {
  const { data: reports = [], isLoading, isError, refetch } = useReportSampleTypes();
  const { data: types = [] } = useSampleTypes();
  const [search, setSearch] = useState("");
  const [missingOnly, setMissingOnly] = useState(false);
  const missing = reports.filter((r) => r.sampleTypeIds.length === 0).length;
  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return reports.filter(
      (r) =>
        (!missingOnly || r.sampleTypeIds.length === 0) &&
        (!needle || r.name.toLowerCase().includes(needle)),
    );
  }, [reports, search, missingOnly]);

  return (
    <section className="flow-card bill-stack" aria-label="Sample type for each report">
      <div className="fset__cardhead">
        <h2 className="flow-sec-title">Sample type for each report</h2>
        <span className="fset__count">{missing} missing</span>
      </div>
      <div className="fset__cardsub">
        Which tube each report needs, for tests ordered in Scribe. A report can need more than one
        tube (HOMA IR needs Serum and Fluoride). HealthRay cases already say which tube each test
        goes in. Tests left without a type are placed by the technician when printing.
      </div>
      <div className="lbl-set__filters">
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder="Search reports by name"
          label="Search reports"
          alwaysOpen
        />
        <label className="fset__check">
          <input
            type="checkbox"
            checked={missingOnly}
            onChange={(e) => setMissingOnly(e.target.checked)}
          />
          Only reports without a sample type
        </label>
      </div>
      {isLoading ? (
        <div className="fset__cardsub">Loading…</div>
      ) : isError ? (
        <div className="fset__cardsub">
          Could not load the reports.{" "}
          <button
            type="button"
            className="flow-btn flow-btn-ghost flow-btn-mini"
            onClick={() => refetch()}
          >
            Try again
          </button>
        </div>
      ) : shown.length ? (
        <div className="fset__scroll">
          <table className="flow-table lbl-set__matrix" aria-label="Sample type for each report">
            <thead>
              <tr>
                <th scope="col">Report</th>
                {types.map((type) => (
                  <th key={type.id} scope="col" className="lbl-set__cell" title={type.name}>
                    {type.suffix}
                    <span className="lbl-set__type-name">{type.name}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((report) => (
                <ReportRow key={report.reportId} report={report} types={types} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="fset__cardsub">
          {reports.length ? "No reports match the search." : "No lab reports in the catalogue yet."}
          {search || missingOnly ? (
            <>
              {" "}
              <button
                type="button"
                className="flow-btn flow-btn-ghost flow-btn-mini"
                onClick={() => {
                  setSearch("");
                  setMissingOnly(false);
                }}
              >
                Clear filters
              </button>
            </>
          ) : null}
        </div>
      )}
    </section>
  );
}

import { useState } from "react";
import LoadingRows from "../giniflow/LoadingRows.jsx";
import { useAnalyzerCoverage } from "../../queries/hooks/useLabAnalyzers";
import InfoTip from "../ui/InfoTip.jsx";
import { plural } from "./display";
import TableLoading from "../ui/TableLoading";

export default function CoverageCard() {
  const [open, setOpen] = useState(false);
  const { data: rows = [], isLoading, isFetching, isError, refetch } = useAnalyzerCoverage(open);
  const reports = [...new Set(rows.map((row) => row.reportName))];
  return (
    <section className="flow-card bill-stack" aria-label="Tests without an analyzer code">
      <div className="fset__cardhead">
        <h2 className="flow-sec-title">Tests without an analyzer code</h2>
        <InfoTip label="tests without an analyzer code">
          Report tests no active analyzer can fill. Their results still have to be typed in.
        </InfoTip>
        <button
          type="button"
          className="flow-btn flow-btn-ghost flow-btn-mini"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "Hide" : "Show"}
        </button>
      </div>
      {!open ? null : isLoading ? (
        <LoadingRows label="Loading the coverage list…" type="table" rows={4} />
      ) : isError ? (
        <div className="fset__cardsub">
          Could not load the list.{" "}
          <button
            type="button"
            className="flow-btn flow-btn-ghost flow-btn-mini"
            onClick={() => refetch()}
          >
            Try again
          </button>
        </div>
      ) : rows.length ? (
        <>
          <div className="fset__cardsub">
            {plural(rows.length, "test")} on {plural(reports.length, "report")}
          </div>
          <div className="fset__scroll lan-preview">
            <TableLoading loading={isFetching} />
            <table className="flow-table" aria-label="Tests without an analyzer code">
              <thead>
                <tr>
                  <th>Report</th>
                  <th>Test</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={`${row.reportId}-${row.testId}`}>
                    <td data-label="Report">{row.reportName}</td>
                    <td data-label="Test">{row.testName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="fset__cardsub">Every report test has a code on an active analyzer.</div>
      )}
    </section>
  );
}

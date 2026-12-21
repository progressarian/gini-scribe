import { useState } from "react";
import Dropdown from "../../ui/Dropdown";
import { useAnalyzerBench, useAnalyzerScans } from "../../../queries/hooks/useLabAnalyzers";
import { istToday, time } from "./analyzerDisplay";

const needsAttention = (scan) => !scan.found || scan.isRepeat || scan.unrouted.length > 0;

function ScanStatus({ scan }) {
  if (!scan.found) {
    return (
      <>
        <span className="arv-flag arv-flag--crit">No order found</span>
        <div className="arv-muted">No tube in Scribe has this barcode</div>
      </>
    );
  }
  return (
    <>
      {scan.isRepeat ? (
        <>
          <span className="arv-flag arv-flag--warn">Scanned again</span>
          <div className="arv-alarm">
            This tube was already sent to {scan.analyzerName}. The tests were sent again.
          </div>
        </>
      ) : scan.hostCodes.length ? (
        <span className="arv-flag arv-flag--ok">Order sent</span>
      ) : (
        <span className="arv-flag arv-flag--warn">Nothing to run here</span>
      )}
      {scan.unrouted.length ? (
        <div className="arv-alarm">Machine not chosen: {scan.unrouted.join(", ")}</div>
      ) : null}
    </>
  );
}

export default function AnalyzerScansView() {
  const [date, setDate] = useState(istToday());
  const [analyzerId, setAnalyzerId] = useState("");
  const [only, setOnly] = useState("");
  const { data: bench = [] } = useAnalyzerBench();
  const { data, isLoading, isError, refetch } = useAnalyzerScans({ analyzerId, date });
  const scans = data?.scans || [];
  const rows = only ? scans.filter(needsAttention) : scans;

  return (
    <section aria-label="Barcode scans">
      <p className="op-intro">
        Every tube an analyzer scanned, and the tests Scribe sent back. While the lab PC is offline
        it answers from its saved copy, and those scans are not listed.
      </p>
      <div className="op-filters">
        <label className="op-date">
          Day
          <input
            className="op-input"
            type="date"
            value={date}
            max={istToday()}
            onChange={(e) => setDate(e.target.value || istToday())}
          />
        </label>
        <Dropdown
          ariaLabel="Analyzer"
          value={analyzerId}
          options={[
            { value: "", label: "All analyzers" },
            ...bench.map((a) => ({ value: String(a.id), label: a.name })),
          ]}
          onChange={setAnalyzerId}
        />
        <Dropdown
          ariaLabel="Scan status"
          value={only}
          options={[
            { value: "", label: `All scans (${scans.length})` },
            {
              value: "attention",
              label: `Needs attention (${scans.filter(needsAttention).length})`,
            },
          ]}
          onChange={setOnly}
        />
      </div>
      {isLoading ? (
        <div className="empty-note">Loading scans…</div>
      ) : isError ? (
        <div className="empty-note">
          Could not load the scans.{" "}
          <button type="button" className="st-btn st-btn-g" onClick={() => refetch()}>
            Try again
          </button>
        </div>
      ) : !rows.length ? (
        <div className="empty-note">
          {only
            ? "No scans need attention on this day."
            : "No analyzer asked for an order on this day. Scans appear when an analyzer is set to Host query in Settings → Lab → Analyzers."}
        </div>
      ) : (
        <div className="ltablewrap">
          <table className="op-table arv-table" aria-label="Barcode scans">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Tube</th>
                <th scope="col">Patient</th>
                <th scope="col">Machine</th>
                <th scope="col">Tests sent</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((scan) => (
                <tr key={scan.id}>
                  <td>{time(scan.requestedAt)}</td>
                  <td>{scan.accession}</td>
                  <td>
                    {scan.patient?.name || "—"}
                    {scan.patient ? (
                      <div className="arv-muted">Health ID {scan.patient.healthId || "—"}</div>
                    ) : null}
                  </td>
                  <td>{scan.analyzerName}</td>
                  <td>
                    {scan.tests.join(", ") || "None"}
                    {scan.hostCodes.length ? (
                      <div className="arv-muted">Codes {scan.hostCodes.join(", ")}</div>
                    ) : null}
                  </td>
                  <td>
                    <ScanStatus scan={scan} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data?.more ? (
        <p className="op-intro">
          Showing the latest {scans.length} scans. Pick one analyzer to see fewer.
        </p>
      ) : null}
    </section>
  );
}

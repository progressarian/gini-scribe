import { ArrowDown, ArrowUp } from "lucide-react";
import "./ReportSheet.css";

const FLAG_TEXT = {
  HIGH: "High",
  LOW: "Low",
  H: "High",
  L: "Low",
  HH: "Very high",
  LL: "Very low",
  CRITICAL: "Critical",
};

export const flagText = (flag) => FLAG_TEXT[String(flag || "").toUpperCase()] || null;

const isLowFlag = (flag) => /^L/i.test(String(flag || ""));

const dateText = (raw) =>
  raw
    ? new Date(raw.length === 10 ? `${raw}T00:00:00+05:30` : raw).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        year: "numeric",
        ...(raw.length > 10 && { hour: "numeric", minute: "2-digit" }),
      })
    : null;

function Letterhead({ hospital }) {
  return (
    <header className="rs-head">
      {hospital.logo ? <img src={hospital.logo} alt="" className="rs-logo" /> : null}
      <div>
        <p className="rs-hospital">{hospital.name}</p>
        {hospital.tagline ? <p>{hospital.tagline}</p> : null}
        <p>{hospital.address}</p>
        <p>{hospital.phone}</p>
      </div>
    </header>
  );
}

function FlagBadge({ flag }) {
  const low = isLowFlag(flag);
  const Icon = low ? ArrowDown : ArrowUp;
  return (
    <span className={`rs-flag${low ? " rs-flag--low" : ""}`}>
      <Icon size={12} aria-hidden="true" />
      {flagText(flag)}
    </span>
  );
}

function ResultRow({ row, showUnit }) {
  const flag = flagText(row.flag);
  return (
    <tr className={flag ? "rs-row--flag" : undefined}>
      <th scope="row">
        {row.test_name}
        {row.ref_range ? <span className="rs-range-inline">Range: {row.ref_range}</span> : null}
      </th>
      <td className="rs-value">
        <span className="rs-number">{row.value ?? "—"}</span>
        {showUnit && row.unit ? <span className="rs-unit-inline"> {row.unit}</span> : null}
        {flag ? (
          <>
            {" "}
            <FlagBadge flag={row.flag} />
          </>
        ) : null}
      </td>
      {showUnit ? <td className="rs-unit">{row.unit || ""}</td> : null}
      <td className="rs-range">{row.ref_range || "—"}</td>
    </tr>
  );
}

function Results({ report }) {
  const { columns, sections } = report;
  const showUnit = sections.some(({ rows }) => rows.some((row) => row.unit));
  return (
    <table className="rs-table">
      <thead>
        <tr>
          <th scope="col">{columns.test || "Test"}</th>
          <th scope="col">{columns.result || "Result"}</th>
          {showUnit ? (
            <th scope="col" className="rs-unit">
              {columns.unit || "Unit"}
            </th>
          ) : null}
          <th scope="col" className="rs-range">
            {columns.range || "Reference range"}
          </th>
        </tr>
      </thead>
      {sections.map(({ name, rows }, index) => (
        <tbody key={`${name}-${index}`}>
          {name ? (
            <tr className="rs-group">
              <th scope="rowgroup" colSpan={2}>
                {name}
              </th>
              {showUnit ? <td className="rs-unit" /> : null}
              <td className="rs-range" />
            </tr>
          ) : null}
          {rows.map((row, at) => (
            <ResultRow key={`${row.test_name}-${at}`} row={row} showUnit={showUnit} />
          ))}
        </tbody>
      ))}
    </table>
  );
}

export default function ReportSheet({ data }) {
  const { report } = data;
  const details = [
    ["Name", data.patient_name],
    ["Referred by", report.referrer],
    ["Collected on", dateText(report.collected)],
    ["Reported on", dateText(report.reported) || dateText(data.doc_date)],
  ].filter(([, value]) => value);
  return (
    <article
      className="rs-sheet"
      aria-labelledby="rs-title"
      style={{ "--rs-accent": report.accent }}
    >
      <Letterhead hospital={report.hospital} />
      <dl className="rs-details">
        {details.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <h1 id="rs-title" className="rs-title">
        {report.sections.length ? report.title : data.title || report.title}
        {data.amended ? " (Amended)" : ""}
      </h1>
      {report.sections.length ? (
        <>
          <Results report={report} />
          {report.end_text ? <p className="rs-end">{report.end_text}</p> : null}
        </>
      ) : (
        <p className="rs-end">Open the PDF to see this report.</p>
      )}
    </article>
  );
}

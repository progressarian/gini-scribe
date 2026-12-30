import { ListEmpty } from "../ListStates";
import CardTitle from "../CardTitle";
import "./rxCharts.css";

function Legend({ series }) {
  return (
    <ul className="prc-legend">
      {series.map((s) => (
        <li key={s.key}>
          <span className="prc-key" style={{ background: s.color }} aria-hidden="true" />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

function DataTable({ title, nameLabel, rows, columns }) {
  return (
    <details className="prc-table">
      <summary>Show as table</summary>
      <div className="fset__scroll">
        <table className="flow-table phs-table" aria-label={title}>
          <thead>
            <tr>
              <th>{nameLabel}</th>
              {columns.map((c) => (
                <th key={c.label} className="phs-num">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <td data-label={nameLabel}>{row.name}</td>
                {columns.map((c) => (
                  <td key={c.label} data-label={c.label} className="phs-num">
                    {c.value(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function ChartTip({ active, payload, columns }) {
  const row = active && payload?.length ? payload[0].payload : null;
  if (!row) return null;
  return (
    <div className="prc-tip">
      <strong>{row.fullName ?? row.name}</strong>
      <dl>
        {columns.map((c) => (
          <div key={c.label}>
            <dt>
              {c.color ? (
                <span className="prc-key" style={{ background: c.color }} aria-hidden="true" />
              ) : null}
              {c.label}
            </dt>
            <dd>{c.value(row)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export default function ChartCard({
  id,
  icon,
  title,
  info,
  series = [],
  nameLabel,
  rows,
  columns,
  empty,
  wide = false,
  children,
}) {
  return (
    <section className={`flow-card prc-card${wide ? " prc-card--wide" : ""}`} aria-labelledby={id}>
      <div className="fset__cardhead">
        <CardTitle icon={icon} id={id} info={info}>
          {title}
        </CardTitle>
      </div>
      {empty ? (
        <ListEmpty>{empty}</ListEmpty>
      ) : (
        <>
          {series.length > 1 ? <Legend series={series} /> : null}
          <div className="prc-plot">{children}</div>
          <DataTable title={title} nameLabel={nameLabel} rows={rows} columns={columns} />
        </>
      )}
    </section>
  );
}

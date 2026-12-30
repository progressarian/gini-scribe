import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartLine } from "lucide-react";
import CardIcon from "./CardIcon";
import { bucketAxisLabel, bucketLabel, money, niceAxis, PERIOD_LABELS } from "./dashboardText";
import {
  AXIS_TICK,
  COLLECTED_COLOR,
  CURVE,
  GRID_COLOR,
  HOVER_LINE,
  REVENUE_COLOR,
} from "./chartTheme";
import ReportLink from "./ReportLink";

const SERIES_OF = [
  { key: "net_revenue", label: "Net revenue", basis: "by bill date", color: REVENUE_COLOR },
  { key: "collected", label: "Collected", basis: "by payment date", color: COLLECTED_COLOR },
];

const fillId = (key) => `bdash-fill-${key}`;

function TrendLegend({ total }) {
  return (
    <ul className="bdash-legendbar">
      {SERIES_OF.map((series) => (
        <li key={series.key}>
          <span className="bdash-key" style={{ background: series.color }} aria-hidden="true" />
          <span>
            {series.label} <span className="bdash-muted">{series.basis}</span>
          </span>
          <strong>{money(total[series.key])}</strong>
        </li>
      ))}
    </ul>
  );
}

function TrendTip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <div className="bdash-tip">
      <div className="bdash-tip__title">
        {row.label}
        {row.partial ? " (part)" : ""}
      </div>
      {SERIES_OF.map((series) => (
        <div key={series.key} className="bdash-tip__row">
          <span className="bdash-key" style={{ background: series.color }} aria-hidden="true" />
          {series.label}
          <strong>{money(row[series.key])}</strong>
        </div>
      ))}
      <div className="bdash-tip__row">
        Pending <strong>{money(row.pending)}</strong>
      </div>
      {row.drill ? <div className="bdash-tip__hint">Click to open this {row.unit}</div> : null}
    </div>
  );
}

export default function RevenueTrend({ data, onPick }) {
  const period = data.filters.period;
  const rows = data.rows.map((row) => ({
    ...row,
    label: bucketLabel(row, period),
    axisLabel: bucketAxisLabel(row, period),
    drill: period !== "day",
    unit: PERIOD_LABELS[period].toLowerCase(),
  }));
  const empty = rows.every((row) => !row.net_revenue && !row.collected);
  const axis = niceAxis(rows.flatMap((row) => [row.net_revenue, row.collected]));
  const single = rows.length === 1;
  const pick = (state) => {
    const row = state?.activePayload?.[0]?.payload;
    if (row && period !== "day") onPick(row);
  };
  return (
    <section className="flow-card bdash-card" aria-labelledby="bdash-trend">
      <div className="fset__cardhead">
        <CardIcon icon={ChartLine} tone="collected" />
        <h2 id="bdash-trend" className="flow-sec-title">
          Revenue and collections by {PERIOD_LABELS[period].toLowerCase()}
        </h2>
        <ReportLink report="collections" title="Collections" filters={data.filters} />
      </div>
      {empty ? (
        <div className="bill-allclear">No revenue or collections in this range.</div>
      ) : (
        <>
          <TrendLegend total={data.total} />
          <div className="bdash-chart">
            <ResponsiveContainer width="100%" height={280}>
              <AreaChart
                data={rows}
                margin={{ top: 12, right: 16, bottom: 0, left: 0 }}
                onClick={pick}
                style={period !== "day" ? { cursor: "pointer" } : undefined}
              >
                <defs>
                  {SERIES_OF.map((series) => (
                    <linearGradient
                      key={series.key}
                      id={fillId(series.key)}
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop offset="0%" stopColor={series.color} stopOpacity={0.18} />
                      <stop offset="100%" stopColor={series.color} stopOpacity={0} />
                    </linearGradient>
                  ))}
                </defs>
                <CartesianGrid stroke={GRID_COLOR} vertical={false} />
                <XAxis
                  dataKey="axisLabel"
                  tick={AXIS_TICK}
                  tickLine={false}
                  tickMargin={8}
                  axisLine={{ stroke: "#cbd5e1" }}
                  minTickGap={24}
                />
                <YAxis
                  tick={AXIS_TICK}
                  tickLine={false}
                  axisLine={false}
                  width={56}
                  domain={axis.domain}
                  ticks={axis.ticks}
                  tickFormatter={axis.format}
                />
                <Tooltip content={<TrendTip />} cursor={HOVER_LINE} />
                {SERIES_OF.map((series) => (
                  <Area
                    key={series.key}
                    type={CURVE}
                    dataKey={series.key}
                    name={series.label}
                    stroke={series.color}
                    strokeWidth={2.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill={`url(#${fillId(series.key)})`}
                    dot={
                      single ? { r: 5, fill: series.color, stroke: "#fff", strokeWidth: 2 } : false
                    }
                    activeDot={{ r: 5, fill: series.color, stroke: "#fff", strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                ))}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
      <details className="bdash-table-toggle">
        <summary>Show as table</summary>
        <div className="fset__scroll">
          <table className="flow-table brep-table" aria-label="Revenue and collections">
            <thead>
              <tr>
                <th scope="col">{PERIOD_LABELS[period]}</th>
                <th scope="col" className="brep-num">
                  Net revenue
                </th>
                <th scope="col" className="brep-num">
                  Collected
                </th>
                <th scope="col" className="brep-num">
                  Pending
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.bucket}>
                  <th scope="row">
                    {row.label}
                    {row.partial ? " (part)" : ""}
                  </th>
                  <td className="brep-num">{money(row.net_revenue)}</td>
                  <td className="brep-num">{money(row.collected)}</td>
                  <td className="brep-num">{money(row.pending)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

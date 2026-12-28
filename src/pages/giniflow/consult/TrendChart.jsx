import { useId } from "react";
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { dayText } from "../../../components/giniflow/lab/labDisplay";
import { chartScale, readingText, shortDay, timeOf, timeSpan, withUnit } from "./trendNumbers";

const AXIS_TICK = { fontSize: 12, fill: "var(--ink3)" };
const dotOf = (color) => ({ r: 2.5, fill: color, stroke: "var(--white)", strokeWidth: 1 });
const activeDotOf = (color) => ({ r: 4, fill: color, stroke: "var(--white)", strokeWidth: 2 });

function ReadingTip({ active, payload, unit }) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="trend-tip">
      <strong>{withUnit(readingText(point), unit)}</strong>
      <span>{dayText(point.date)}</span>
      <span>{point.source}</span>
    </div>
  );
}

export default function TrendChart({ label, series, unit, goal }) {
  const fillId = useId();
  const paired = series.some((point) => point.second != null);
  const data = series.map((point) => ({
    ...point,
    time: timeOf(point.date),
    ...(point.second != null && { pressure: [point.second, point.value] }),
  }));
  const { domain, ticks } = chartScale(series, goal);
  const limits = [goal?.low, goal?.high].filter((limit) => limit != null);
  const line = { type: "monotone", strokeWidth: 2.5, isAnimationActive: false };

  return (
    <figure className="trend-chart">
      <figcaption className="trend-key">
        <span className="trend-key__line">{paired ? "Systolic" : label}</span>
        {paired && <span className="trend-key__line is-second">Diastolic</span>}
        {goal && (
          <span className={`trend-key__goal${paired ? " is-line" : ""}`}>
            {goal.kind === "target" ? "Target" : "Normal range"}
            {paired ? " (systolic)" : ""}
          </span>
        )}
      </figcaption>
      <ResponsiveContainer width="100%" height={240}>
        <ComposedChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--gini)" stopOpacity={0.16} />
              <stop offset="100%" stopColor="var(--gini)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--bd)" vertical={false} />
          {goal && !paired && (
            <ReferenceArea
              y1={goal.low ?? domain[0]}
              y2={goal.high ?? domain[1]}
              fill="var(--grn)"
              fillOpacity={0.07}
            />
          )}
          {limits.map((limit) => (
            <ReferenceLine key={limit} y={limit} stroke="var(--grn)" strokeDasharray="4 4" />
          ))}
          <XAxis
            dataKey="time"
            type="number"
            scale="time"
            domain={timeSpan(data)}
            ticks={data.map((point) => point.time)}
            tickFormatter={shortDay}
            tick={AXIS_TICK}
            tickLine={false}
            tickMargin={8}
            minTickGap={24}
            interval="preserveStartEnd"
            axisLine={{ stroke: "var(--bd2)" }}
          />
          <YAxis
            width={48}
            domain={domain}
            ticks={ticks}
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={false}
          />
          <Tooltip
            content={<ReadingTip unit={unit} />}
            cursor={{ stroke: "var(--bd2)", strokeWidth: 1 }}
            isAnimationActive={false}
          />
          {paired && (
            <Bar
              dataKey="pressure"
              barSize={12}
              radius={6}
              fill="var(--gini)"
              fillOpacity={0.16}
              isAnimationActive={false}
            />
          )}
          <Area
            {...line}
            dataKey="value"
            stroke="var(--gini)"
            fill={paired ? "none" : `url(#${fillId})`}
            dot={dotOf("var(--gini)")}
            activeDot={activeDotOf("var(--gini)")}
          />
          {paired && (
            <Line
              {...line}
              dataKey="second"
              connectNulls
              stroke="var(--ink3)"
              dot={dotOf("var(--ink3)")}
              activeDot={activeDotOf("var(--ink3)")}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </figure>
  );
}

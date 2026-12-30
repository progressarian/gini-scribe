import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useIsMobile } from "../../../hooks/useIsMobile";
import {
  AXIS_TICK,
  CURVE,
  GRID_COLOR,
  HOVER_BAND,
  HOVER_LINE,
} from "../../billing/dashboard/chartTheme";
import { ChartTip } from "./ChartCard";

const HEIGHT = 240;
const ROW_HEIGHT = 32;
const BAR_SIZE = 18;
const AXIS_LINE = { stroke: "#cbd5e1" };
const MARGIN = { top: 12, right: 16, bottom: 0, left: 0 };

const timeAxis = (
  <XAxis
    dataKey="axisName"
    tick={AXIS_TICK}
    tickLine={false}
    tickMargin={8}
    axisLine={AXIS_LINE}
    minTickGap={24}
  />
);

export function TimeColumns({ rows, series, columns, axis = {} }) {
  return (
    <ResponsiveContainer width="100%" height={HEIGHT}>
      <BarChart data={rows} margin={MARGIN}>
        <CartesianGrid stroke={GRID_COLOR} vertical={false} />
        {timeAxis}
        <YAxis
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={false}
          width={56}
          allowDecimals={false}
          domain={axis.domain}
          ticks={axis.ticks}
          tickFormatter={axis.format}
        />
        <Tooltip content={<ChartTip columns={columns} />} cursor={HOVER_BAND} />
        {series.map((s) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            stackId="all"
            fill={s.color}
            stroke="#fff"
            strokeWidth={1}
            radius={series.length === 1 ? [4, 4, 0, 0] : 0}
            maxBarSize={24}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function PercentLine({ rows, dataKey, color, columns }) {
  return (
    <ResponsiveContainer width="100%" height={HEIGHT}>
      <LineChart data={rows} margin={MARGIN}>
        <CartesianGrid stroke={GRID_COLOR} vertical={false} />
        {timeAxis}
        <YAxis
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={false}
          width={56}
          domain={[0, 100]}
          ticks={[0, 25, 50, 75, 100]}
          tickFormatter={(value) => `${value}%`}
        />
        <Tooltip content={<ChartTip columns={columns} />} cursor={HOVER_LINE} />
        <Line
          type={CURVE}
          dataKey={dataKey}
          stroke={color}
          strokeWidth={2}
          strokeLinecap="round"
          connectNulls
          dot={{ r: 4, fill: color, stroke: "#fff", strokeWidth: 2 }}
          activeDot={{ r: 5, fill: color, stroke: "#fff", strokeWidth: 2 }}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function RankedBars({ rows, series, columns, totalKey }) {
  const narrow = useIsMobile(640);
  const nameMax = narrow ? 14 : 24;
  return (
    <ResponsiveContainer width="100%" height={rows.length * ROW_HEIGHT + 16}>
      <BarChart
        data={rows}
        layout="vertical"
        margin={{ top: 4, right: 48, bottom: 4, left: narrow ? 0 : 8 }}
      >
        <XAxis hide type="number" />
        <YAxis
          type="category"
          dataKey="name"
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={AXIS_LINE}
          width={narrow ? 104 : 176}
          interval={0}
          tickFormatter={(name) =>
            name.length > nameMax ? `${name.slice(0, nameMax - 1)}…` : name
          }
        />
        <Tooltip content={<ChartTip columns={columns} />} cursor={HOVER_BAND} />
        {series.map((s, i) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            stackId="all"
            fill={s.color}
            stroke="#fff"
            strokeWidth={1}
            radius={series.length === 1 ? [0, 4, 4, 0] : 0}
            maxBarSize={BAR_SIZE}
            isAnimationActive={false}
          >
            {i === series.length - 1 ? (
              <LabelList dataKey={totalKey} position="right" fontSize={12} fill="#334155" />
            ) : null}
          </Bar>
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

import { useId } from "react";
import { Area, AreaChart, ResponsiveContainer, YAxis } from "recharts";
import { CURVE, REVENUE_COLOR } from "./chartTheme";

function LastDot({ cx, cy, index, points }) {
  if (index !== points - 1 || cx === undefined) return null;
  return <circle cx={cx} cy={cy} r={3.5} fill={REVENUE_COLOR} stroke="#fff" strokeWidth={1.5} />;
}

export default function Sparkline({ values }) {
  const fill = `spark-${useId().replaceAll(":", "")}`;
  if (!values || values.length < 3) return null;
  const rows = values.map((value, index) => ({ index, value }));
  return (
    <div className="bdash-spark" aria-hidden="true">
      <ResponsiveContainer width="100%" height={36}>
        <AreaChart data={rows} margin={{ top: 5, right: 5, bottom: 2, left: 0 }}>
          <defs>
            <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={REVENUE_COLOR} stopOpacity={0.16} />
              <stop offset="100%" stopColor={REVENUE_COLOR} stopOpacity={0} />
            </linearGradient>
          </defs>
          <YAxis hide domain={["dataMin", "dataMax"]} />
          <Area
            type={CURVE}
            dataKey="value"
            stroke={REVENUE_COLOR}
            strokeOpacity={0.7}
            strokeWidth={1.75}
            fill={`url(#${fill})`}
            isAnimationActive={false}
            dot={({ key, ...props }) => <LastDot key={key} {...props} points={rows.length} />}
            activeDot={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

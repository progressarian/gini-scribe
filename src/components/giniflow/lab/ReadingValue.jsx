const FLAG = {
  CRITICAL: { label: "Critical", tone: "b-red" },
  HIGH: { label: "High", tone: "b-red" },
  LOW: { label: "Low", tone: "b-amb" },
};

export default function ReadingValue({ reading, unit = reading.unit }) {
  const flag = FLAG[reading.flag];
  return (
    <span className="past-rd__value">
      <strong>{reading.value}</strong> {unit}{" "}
      {flag && <span className={`badge ${flag.tone}`}>{flag.label}</span>}
    </span>
  );
}

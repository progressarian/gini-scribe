import CounterSelect from "../billing/counter/CounterSelect";
import "./stationSelect.css";

export default function StationSelect({ className = "", ...props }) {
  return (
    <CounterSelect {...props} className={`st-dd ${className}`.trim()} listClassName="doc-dd-soft" />
  );
}

import Dropdown from "../../ui/Dropdown";
import StationDateFilter from "../StationDateFilter";
import { useAnalyzerBench } from "../../../queries/hooks/useLabAnalyzers";
import { istToday } from "./analyzerDisplay";

export default function AnalyzerFilters({ date, onDate, analyzerId, onAnalyzer, children }) {
  const { data: bench = [] } = useAnalyzerBench();
  const today = istToday();
  return (
    <div className="op-filters">
      <StationDateFilter
        date={date === today ? "" : date}
        today={today}
        onDate={onDate}
        label="Day"
        inline
      />
      <Dropdown
        ariaLabel="Analyzer"
        value={analyzerId}
        options={[
          { value: "", label: "All analyzers" },
          ...bench.map((a) => ({ value: String(a.id), label: a.name })),
        ]}
        onChange={onAnalyzer}
      />
      {children}
    </div>
  );
}

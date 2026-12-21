import { useMemo } from "react";
import SampleTypeMatrix from "./SampleTypeMatrix";
import { useReportSampleTypes, useSetReportSampleTypes } from "../../queries/hooks/useLabLabels";

export default function ReportSampleTypesCard() {
  const query = useReportSampleTypes();
  const save = useSetReportSampleTypes();
  const rows = useMemo(
    () => (query.data || []).map((report) => ({ ...report, id: report.reportId })),
    [query.data],
  );
  return (
    <SampleTypeMatrix
      title="Sample type for each report"
      noun="report"
      hint="Tick the tube each report needs. You can tick more than one. Tests in the report use it unless they have their own. Changes save straight away."
      rows={rows}
      query={query}
      save={save}
    />
  );
}

import { useMemo } from "react";
import SampleTypeMatrix from "./SampleTypeMatrix";
import { useSetTestSampleTypes, useTestSampleTypes } from "../../queries/hooks/useLabLabels";

export default function TestSampleTypesCard() {
  const query = useTestSampleTypes();
  const save = useSetTestSampleTypes();
  const rows = useMemo(
    () =>
      (query.data || []).map((test) => ({
        ...test,
        id: test.testId,
        inheritedTypeIds: test.reportSampleTypeIds,
      })),
    [query.data],
  );
  return (
    <SampleTypeMatrix
      title="Sample type for each test"
      noun="test"
      hint="A tick here wins over the report's sample type. Tests left empty use their report's sample type when they have one."
      rows={rows}
      query={query}
      save={save}
      inheritedLabel="From report"
    />
  );
}

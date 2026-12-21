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
      hint="Tick the tube each test goes in. You can tick more than one. With no tick, a test uses its report's sample type. Changes save straight away."
      rows={rows}
      query={query}
      save={save}
      inheritedReason="Automatic, from its report"
    />
  );
}

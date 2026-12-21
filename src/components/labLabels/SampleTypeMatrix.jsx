import { useMemo } from "react";
import { useSampleTypes } from "../../queries/hooks/useLabLabels";
import LinkMatrix from "../labSettings/LinkMatrix";
import TubeSwatch from "./TubeSwatch";

export default function SampleTypeMatrix({ rows, save, ...matrix }) {
  const { data: types = [] } = useSampleTypes();
  const columns = types.map((type) => ({
    id: type.id,
    name: type.name,
    short: type.suffix,
    head: (
      <>
        <span className="lbl-tube lbl-tube--center">
          <TubeSwatch hex={type.tubeHex} />
          {type.suffix}
        </span>
        <span className="lbl-set__type-name">{type.name}</span>
      </>
    ),
  }));
  const matrixRows = useMemo(
    () =>
      rows.map((row) => ({
        id: row.id,
        name: row.name,
        chosen: row.sampleTypeIds,
        inherited: row.inheritedTypeIds,
      })),
    [rows],
  );
  return (
    <LinkMatrix
      {...matrix}
      linkNoun="sample type"
      missingLabel="No sample type"
      rows={matrixRows}
      columns={columns}
      onSave={(id, sampleTypeIds) => save.mutateAsync({ id, sampleTypeIds })}
    />
  );
}

import { useMemo } from "react";
import { useSampleTypes } from "../../queries/hooks/useLabLabels";
import LinkMatrix from "../labSettings/LinkMatrix";
import TubeSwatch from "./TubeSwatch";

const describeWith = (types, inheritedReason) => (row, chosen) => {
  const names = (ids) =>
    types
      .filter((type) => ids.includes(type.id))
      .map((type) => type.name)
      .join(", ");
  if (chosen.length) return { tone: "chosen", label: names(chosen), reason: "Chosen here" };
  if (row.inherited?.length)
    return { tone: "auto", label: names(row.inherited), reason: inheritedReason };
  return { tone: "missing", label: "Not set", reason: "Staff choose at collection" };
};

export default function SampleTypeMatrix({ rows, save, inheritedReason, ...matrix }) {
  const { data: types = [] } = useSampleTypes();
  const columns = types.map((type) => ({
    id: type.id,
    name: type.name,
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
      statusHead="Goes in"
      describe={describeWith(types, inheritedReason)}
      rows={matrixRows}
      columns={columns}
      onSave={(id, sampleTypeIds) => save.mutateAsync({ id, sampleTypeIds })}
    />
  );
}

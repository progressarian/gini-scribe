import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useSetTestMachines, useTestMachines } from "../../queries/hooks/useLabAnalyzers";
import LinkMatrix from "../labSettings/LinkMatrix";
import { NO_MACHINE, machineNames, modelIdsOf } from "./display";

const chosenOf = (modelIds) =>
  modelIds === null ? [] : modelIds.length ? modelIds : [NO_MACHINE.id];

const noteFor = (withoutCode, machines) =>
  withoutCode.length ? (
    <>
      No code on {machineNames(withoutCode, machines)}, so this test cannot be sent to it.{" "}
      <Link to="/settings/lab/codes">Add the code</Link>
    </>
  ) : null;

export default function TestMachinesCard() {
  const query = useTestMachines();
  const save = useSetTestMachines();
  const machines = query.data?.machines;
  const columns = [
    ...(machines || []).map((machine) => ({
      id: machine.modelId,
      name: machine.name,
      short: machine.name,
      head: (
        <>
          {machine.name}
          <span className="lbl-set__type-name">
            {machine.takesOrders ? "Can take orders by barcode" : "Start on the machine"}
          </span>
        </>
      ),
    })),
    {
      ...NO_MACHINE,
      exclusive: true,
      head: (
        <>
          {NO_MACHINE.name}
          <span className="lbl-set__type-name">Run by hand</span>
        </>
      ),
    },
  ];
  const rows = useMemo(
    () =>
      (query.data?.tests || []).map((test) => ({
        id: test.testId,
        name: test.name,
        chosen: chosenOf(test.modelIds),
        inherited: test.codeModelIds,
        note: noteFor(test.withoutCode, query.data.machines),
      })),
    [query.data],
  );
  return (
    <LinkMatrix
      title="Machine for each test"
      noun="test"
      linkNoun="machine"
      hint="A tick here wins over the analyzer codes. Tests left empty use the machine that has their code. If there is none, staff are asked at collection."
      rows={rows}
      columns={columns}
      query={query}
      onSave={(id, chosen) => save.mutateAsync({ id, modelIds: modelIdsOf(chosen) })}
      inheritedLabel="From codes"
      missingLabel="Not set"
    />
  );
}

import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useSetTestMachines, useTestMachines } from "../../queries/hooks/useLabAnalyzers";
import LinkMatrix from "../labSettings/LinkMatrix";
import { NO_MACHINE, machineNames, modelIdsOf } from "./display";

const chosenOf = (modelIds) =>
  modelIds === null ? [] : modelIds.length ? modelIds : [NO_MACHINE.id];

const noteFor = ({ testId, withoutCode, hasReport }, machines) => {
  if (!withoutCode.length) return null;
  const names = machineNames(withoutCode, machines);
  return hasReport ? (
    <>
      No code on {names}, so this test cannot be sent to it.{" "}
      <Link to="/settings/lab/codes">Add the code</Link>
    </>
  ) : (
    <>
      No result report is linked, so this test cannot be sent to {names}.{" "}
      <Link to={`/settings/tests/${testId}`}>Link a report</Link>
    </>
  );
};

const runsOn = (row, chosen, machines) => {
  if (chosen.includes(NO_MACHINE.id))
    return { tone: "hand", label: "Run by hand", reason: "Chosen here" };
  if (chosen.length)
    return { tone: "chosen", label: machineNames(chosen, machines), reason: "Chosen here" };
  if (row.inherited.length)
    return {
      tone: "auto",
      label: machineNames(row.inherited, machines),
      reason: "Automatic, from its analyzer code",
    };
  return { tone: "missing", label: "Not set", reason: "Staff choose at collection" };
};

export default function TestMachinesCard() {
  const query = useTestMachines();
  const save = useSetTestMachines();
  const machines = query.data?.machines;
  const columns = [
    ...(machines || []).map((machine) => ({
      id: machine.modelId,
      name: machine.name,
      head: (
        <>
          {machine.name}
          <span className="lbl-set__type-name">
            {machine.takesOrders ? "Gets its tests by barcode" : "Staff start it on the machine"}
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
          <span className="lbl-set__type-name">Always run by hand</span>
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
        note: noteFor(test, query.data.machines),
      })),
    [query.data],
  );
  return (
    <LinkMatrix
      title="Machine for each test"
      noun="test"
      linkNoun="machine"
      hint="Tick the machine that runs each test. You can tick more than one. With no tick, a test runs on the machine that has its analyzer code. Changes save straight away."
      rows={rows}
      columns={columns}
      query={query}
      onSave={(id, chosen) => save.mutateAsync({ id, modelIds: modelIdsOf(chosen) })}
      statusHead="Runs on"
      describe={(row, chosen) => runsOn(row, chosen, machines)}
    />
  );
}

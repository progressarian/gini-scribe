import { useEffect, useId, useState } from "react";
import Checkbox from "../ui/Checkbox";
import ConfirmModal from "../ui/ConfirmModal";
import Dropdown from "../ui/Dropdown";
import LoadingRows from "../giniflow/LoadingRows";
import TubeSwatch from "./TubeSwatch";
import { errorOf } from "../billing/format";
import { NO_MACHINE, machineNames, modelIdsOf } from "../labAnalyzers/display";
import {
  useAssignSampleTest,
  useAssignTestMachine,
  usePrintSampleLabels,
  useSampleLabelPlan,
} from "../../queries/hooks/useLabLabels";
import { SPECIMEN, specimenOf } from "../../../shared/labBridge";
import { LABEL_LIMITS } from "../../../shared/labLabels";
import "./labLabels.css";

const choicesFor = (samples) =>
  Object.fromEntries(
    samples.map((s) => [
      s.id,
      {
        print: samples.every((x) => x.printCount > 0) || s.printCount === 0,
        copies: String(s.stickerCount),
      },
    ]),
  );

const validCopies = (value) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= LABEL_LIMITS.STICKERS.min && n <= LABEL_LIMITS.STICKERS.max;
};

const isSkipped = (copies) => copies !== "" && Number(copies) === 0;

const willPrint = (choice) => Boolean(choice?.print) && !isSkipped(choice.copies);

const typeLabel = (type) => `${type.name} (${type.suffix})`;

function PlaceTest({ test, options, placeholder, rememberLabel, onPlace, busy }) {
  const id = useId();
  const rememberId = useId();
  const [remember, setRemember] = useState(true);
  return (
    <li className="lbl-print__unassigned">
      <span className="lbl-print__test" id={`${id}-label`}>
        {test}
      </span>
      <Dropdown
        id={id}
        value=""
        options={options}
        placeholder={placeholder}
        disabled={busy}
        onChange={(value) => onPlace(test, value, remember)}
      />
      <label className="fset__check lbl-print__remember" htmlFor={rememberId}>
        <Checkbox id={rememberId} checked={remember} disabled={busy} onChange={setRemember} />
        {rememberLabel}
      </label>
    </li>
  );
}

const machineOptionsOf = (machines) => [
  ...machines.map((machine) => ({
    value: String(machine.modelId),
    label: machine.takesOrders ? machine.name : `${machine.name} (start on the machine)`,
  })),
  { value: NO_MACHINE.id, label: "No machine – run by hand" },
];

const machineText = (plan, testName) => {
  const { source, modelIds } = plan.testMachines[testName];
  if (!source) return "machine not chosen";
  return machineNames(modelIds, plan.machines) || "no machine";
};

function TubeTest({ plan, name }) {
  const machine = plan.machines.length ? plan.testMachines[name] : null;
  return (
    <li className={machine && !machine.source ? "is-missing" : undefined}>
      {name}
      {machine ? <span> ({machineText(plan, name)})</span> : null}
    </li>
  );
}

const patientFacts = ({ fileNo, sex, age }) =>
  [fileNo, sex, age != null && `${age} yrs`].filter(Boolean).join(" · ");

export default function PrintLabelsDialog({ target, printBlob, onDone, onClose }) {
  const prepare = useSampleLabelPlan();
  const assign = useAssignSampleTest();
  const assignMachine = useAssignTestMachine();
  const print = usePrintSampleLabels();
  const [plan, setPlan] = useState(null);
  const [choices, setChoices] = useState({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = (next) => {
    setPlan(next);
    setChoices((current) => ({ ...choicesFor(next.samples), ...current }));
  };

  useEffect(() => {
    prepare.mutate(target, {
      onSuccess: load,
      onError: (err) => setError(errorOf(err, "Could not get the samples for this patient")),
    });
  }, []);

  const set = (id, patch) => setChoices({ ...choices, [id]: { ...choices[id], ...patch } });
  const togglePrint = (sample, on) =>
    set(sample.id, {
      print: on,
      ...(on && isSkipped(choices[sample.id].copies)
        ? { copies: String(sample.stickerCount) }
        : {}),
    });
  const chosen = (plan?.samples || []).filter((s) => willPrint(choices[s.id]));
  const badCopies = chosen.some((s) => !validCopies(choices[s.id].copies));
  const stickers = chosen.reduce((sum, s) => sum + Number(choices[s.id].copies || 0), 0);

  const scope = target.kind === "case" ? "case" : "order";
  const savedText = (what, remember, remembered) =>
    !remember
      ? `${what} for this ${scope} only.`
      : remembered
        ? `${what}, and will next time too.`
        : `${what} for now. It is not in the test catalogue, so it could not be saved for next time.`;

  const place = (mutation, body, what, failed) => {
    setError("");
    setNotice("");
    mutation.mutate(
      { ref: target, ...body },
      {
        onSuccess: (next) => {
          load(next);
          setNotice(savedText(what, body.remember, next.remembered));
        },
        onError: (err) => setError(errorOf(err, failed)),
      },
    );
  };

  const onAssign = (testName, value, remember) => {
    const sampleTypeId = Number(value);
    const type = plan.sampleTypes.find((t) => t.id === sampleTypeId);
    place(
      assign,
      { testName, sampleTypeId, remember },
      `${testName} goes on ${type?.name}`,
      "Could not place the test",
    );
  };

  const onMachine = (testName, value, remember) => {
    const modelIds = modelIdsOf([value]).map(Number);
    const name = machineNames(modelIds, plan.machines);
    place(
      assignMachine,
      { testName, modelIds, remember },
      name ? `${testName} runs on ${name}` : `${testName} is run by hand`,
      "Could not save the machine",
    );
  };

  const tubeOptions = (plan?.sampleTypes || []).map((type) => ({
    value: String(type.id),
    label: typeLabel(type),
  }));
  const machineOptions = plan?.machines.length ? machineOptionsOf(plan.machines) : [];
  const notSent = Object.entries(plan?.testMachines || {})
    .filter(([, machine]) => machine.withoutCode.length)
    .map(([name, machine]) => ({
      hasReport: machine.hasReport,
      text: `${name} on ${machineNames(machine.withoutCode, plan.machines)}`,
    }));
  const withoutCode = notSent.filter((test) => test.hasReport).map((test) => test.text);
  const withoutReport = notSent.filter((test) => !test.hasReport).map((test) => test.text);
  const sendsTo = (plan?.machines || [])
    .filter(
      (machine) =>
        machine.sendsAtPrint &&
        chosen.some(
          (s) =>
            specimenOf(s.sampleType.suffix) !== SPECIMEN.UNKNOWN &&
            s.tests.some((name) => {
              const route = plan.testMachines[name];
              return (
                route?.modelIds.includes(machine.modelId) &&
                !route.withoutCode.includes(machine.modelId)
              );
            }),
        ),
    )
    .map((machine) => machine.name)
    .join(" and ");
  const placing = assign.isPending || assignMachine.isPending;

  const onPrint = () => {
    setError("");
    print.mutate(
      {
        samples: chosen.map((s) => ({ id: s.id, copies: Number(choices[s.id].copies) })),
      },
      {
        onSuccess: (blob) => {
          printBlob(blob, `labels-${plan.caseNo}.pdf`);
          onDone(
            `🏷 ${stickers} label${stickers === 1 ? "" : "s"} sent to the printer for case ${plan.caseNo}`,
          );
        },
        onError: (err) => setError(errorOf(err, "Could not print the labels")),
      },
    );
  };

  const body = !plan ? (
    prepare.isPending ? (
      <LoadingRows rows={2} label="Getting the samples" />
    ) : null
  ) : (
    <div className="flow-root lbl-print">
      <div className="lbl-print__who">
        <div>
          <strong>{plan.patient?.name || "Unknown patient"}</strong>
          {plan.patient ? <span>{patientFacts(plan.patient)}</span> : null}
        </div>
        <span className="lbl-print__case">Case {plan.caseNo}</span>
      </div>
      {plan.samples.length ? (
        <table className="flow-table lbl-print__table" aria-label="Tubes to label">
          <thead>
            <tr>
              <th scope="col">Print</th>
              <th scope="col">Sample</th>
              <th scope="col">Stickers</th>
            </tr>
          </thead>
          <tbody>
            {plan.samples.map((s) => (
              <tr key={s.id} className={willPrint(choices[s.id]) ? undefined : "is-off"}>
                <td>
                  <Checkbox
                    aria-label={`Print ${s.sampleType.name}`}
                    checked={willPrint(choices[s.id])}
                    onChange={(on) => togglePrint(s, on)}
                  />
                </td>
                <th scope="row" className="lbl-print__sample">
                  <div className="lbl-print__tube">
                    <span className="lbl-tube">
                      <TubeSwatch hex={s.sampleType.tubeHex} />
                      {s.sampleType.name}
                    </span>
                    <span className="lbl-print__acc">{s.accessionNo}</span>
                    {s.printCount > 0 ? (
                      <span className="lbl-print__printed">Printed {s.printCount}×</span>
                    ) : null}
                  </div>
                  {s.tests.length ? (
                    <ul className="lbl-print__tests">
                      {s.tests.map((name) => (
                        <TubeTest key={name} plan={plan} name={name} />
                      ))}
                    </ul>
                  ) : (
                    <span className="lbl-print__none">No tests on this tube now</span>
                  )}
                </th>
                <td>
                  <input
                    className="jb-assign lbl-print__copies"
                    aria-label={`Stickers for ${s.sampleType.name}`}
                    inputMode="numeric"
                    maxLength={2}
                    aria-invalid={willPrint(choices[s.id]) && !validCopies(choices[s.id].copies)}
                    value={choices[s.id]?.copies ?? ""}
                    onChange={(e) => set(s.id, { copies: e.target.value.replace(/\D/g, "") })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>No tests on this {scope} need a tube yet.</p>
      )}
      {badCopies ? (
        <p className="bill-dialog__error">
          Enter {LABEL_LIMITS.STICKERS.min} to {LABEL_LIMITS.STICKERS.max} stickers for each tube
          you print, or 0 for a tube you do not need yet.
        </p>
      ) : null}
      {plan.unassigned.length ? (
        <div className="lbl-print__assign">
          <strong>Choose a tube</strong>
          <p>These tests have no tube set up. Choose where each one goes.</p>
          <ul>
            {plan.unassigned.map((test) => (
              <PlaceTest
                key={test}
                test={test}
                options={tubeOptions}
                placeholder="Choose the tube…"
                rememberLabel="Use this tube next time"
                onPlace={onAssign}
                busy={placing}
              />
            ))}
          </ul>
        </div>
      ) : null}
      {plan.withoutMachine.length ? (
        <div className="lbl-print__assign" role="group" aria-label="Tests without a machine">
          <strong>Choose a machine</strong>
          <p>
            You can also print now and choose later. Until then these tests are not sent to any
            machine.
          </p>
          <ul>
            {plan.withoutMachine.map((test) => (
              <PlaceTest
                key={test}
                test={test}
                options={machineOptions}
                placeholder="Choose the machine…"
                rememberLabel="Use this machine next time"
                onPlace={onMachine}
                busy={placing}
              />
            ))}
          </ul>
        </div>
      ) : null}
      {sendsTo ? (
        <p className="lbl-print__sends">
          Printing also sends these tests to {sendsTo}. A reprint with the same tests is not sent
          again.
        </p>
      ) : null}
      {withoutCode.length ? (
        <p className="bill-dialog__error">
          No analyzer code for {withoutCode.join(", ")}. Start these on the machine by hand, and ask
          the lab admin to add the code.
        </p>
      ) : null}
      {withoutReport.length ? (
        <p className="bill-dialog__error">
          No result report is linked for {withoutReport.join(", ")}. Start these on the machine by
          hand, and ask the lab admin to link a report in Settings → Tests.
        </p>
      ) : null}
      {notice ? (
        <p className="lbl-print__notice" role="status">
          {notice}
        </p>
      ) : null}
    </div>
  );

  return (
    <ConfirmModal
      open
      variant="brand"
      title="Print sample labels"
      width={640}
      message={body}
      confirmLabel={
        print.isPending
          ? "Printing…"
          : stickers
            ? `Print ${stickers} label${stickers === 1 ? "" : "s"}`
            : "Print"
      }
      cancelLabel="Close"
      busy={print.isPending}
      confirmDisabled={!plan || !chosen.length || badCopies || placing}
      error={error || null}
      onConfirm={onPrint}
      onCancel={onClose}
    />
  );
}

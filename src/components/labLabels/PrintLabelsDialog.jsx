import { useEffect, useId, useState } from "react";
import ConfirmModal from "../ui/ConfirmModal";
import TubeSwatch from "./TubeSwatch";
import { errorOf } from "../billing/format";
import { NO_MACHINE, machineNames, modelIdsOf } from "../labAnalyzers/display";
import {
  useAssignSampleTest,
  useAssignTestMachine,
  usePrintSampleLabels,
  useSampleLabelPlan,
} from "../../queries/hooks/useLabLabels";
import { LABEL_LIMITS, REPRINT_REASON_MAX } from "../../../shared/labLabels";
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

const typeLabel = (type) => `${type.name} (${type.suffix})`;

function PlaceTest({ test, options, placeholder, rememberLabel, onPlace, busy }) {
  const id = useId();
  const rememberId = useId();
  const [remember, setRemember] = useState(true);
  return (
    <li className="lbl-print__unassigned">
      <label htmlFor={id}>{test}</label>
      <select
        id={id}
        className="jb-assign"
        defaultValue=""
        disabled={busy}
        onChange={(e) => e.target.value && onPlace(test, e.target.value, remember)}
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <label className="fset__check lbl-print__remember" htmlFor={rememberId}>
        <input
          id={rememberId}
          type="checkbox"
          checked={remember}
          disabled={busy}
          onChange={(e) => setRemember(e.target.checked)}
        />
        {rememberLabel}
      </label>
    </li>
  );
}

function ChangeTest({ legend, tests, options, text, onPlace, busy }) {
  const testId = useId();
  const targetId = useId();
  const rememberId = useId();
  const [testName, setTestName] = useState("");
  const [target, setTarget] = useState("");
  const [remember, setRemember] = useState(false);
  const current = tests.find((test) => test.name === testName);
  const targets = options.filter((option) => option.value !== current?.value);
  if (!tests.length) return null;
  const change = () =>
    onPlace(testName, target, remember, () => {
      setTestName("");
      setTarget("");
      setRemember(false);
    });
  return (
    <fieldset className="lbl-print__move">
      <legend>{legend}</legend>
      <div className="lbl-print__move-row">
        <div className="fset__field">
          <label htmlFor={testId}>Test</label>
          <select
            id={testId}
            className="jb-assign"
            value={testName}
            disabled={busy}
            onChange={(e) => {
              setTestName(e.target.value);
              setTarget("");
            }}
          >
            <option value="">Choose a test…</option>
            {tests.map((test) => (
              <option key={`${test.name}-${test.value}`} value={test.name}>
                {test.name} — now {test.now}
              </option>
            ))}
          </select>
        </div>
        <div className="fset__field">
          <label htmlFor={targetId}>{text.target}</label>
          <select
            id={targetId}
            className="jb-assign"
            value={target}
            disabled={busy || !testName}
            onChange={(e) => setTarget(e.target.value)}
          >
            <option value="">{text.placeholder}</option>
            {targets.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className="flow-btn flow-btn-ghost"
          disabled={busy || !testName || !target}
          onClick={change}
        >
          {busy ? text.busy : text.button}
        </button>
      </div>
      <label className="fset__check" htmlFor={rememberId}>
        <input
          id={rememberId}
          type="checkbox"
          checked={remember}
          disabled={busy}
          onChange={(e) => setRemember(e.target.checked)}
        />
        {text.remember}
      </label>
    </fieldset>
  );
}

const TUBE_TEXT = {
  target: "Move to",
  placeholder: "Choose the tube…",
  busy: "Moving…",
  button: "Move test",
  remember: "Also use this tube for this test next time",
};

const MACHINE_TEXT = {
  target: "Run on",
  placeholder: "Choose the machine…",
  busy: "Changing…",
  button: "Change machine",
  remember: "Also use this machine for this test next time",
};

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

const testText = (plan, testName) =>
  plan.machines.length && plan.testMachines[testName]
    ? `${testName} (${machineText(plan, testName)})`
    : testName;

export default function PrintLabelsDialog({ target, printBlob, onDone, onClose }) {
  const prepare = useSampleLabelPlan();
  const assign = useAssignSampleTest();
  const assignMachine = useAssignTestMachine();
  const print = usePrintSampleLabels();
  const [plan, setPlan] = useState(null);
  const [choices, setChoices] = useState({});
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const reasonId = useId();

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
  const chosen = (plan?.samples || []).filter((s) => choices[s.id]?.print);
  const reprinting = chosen.some((s) => s.printCount > 0);
  const badCopies = chosen.some((s) => !validCopies(choices[s.id].copies));
  const stickers = chosen.reduce((sum, s) => sum + Number(choices[s.id].copies || 0), 0);

  const scope = target.kind === "case" ? "case" : "order";
  const savedText = (what, remember, remembered) =>
    !remember
      ? `${what} for this ${scope} only.`
      : remembered
        ? `${what}, and will next time too.`
        : `${what} for now. It is not in the test catalogue, so it could not be saved for next time.`;

  const place = (mutation, body, what, failed, onPlaced) => {
    setError("");
    setNotice("");
    mutation.mutate(
      { ref: target, ...body },
      {
        onSuccess: (next) => {
          load(next);
          onPlaced?.();
          setNotice(savedText(what, body.remember, next.remembered));
        },
        onError: (err) => setError(errorOf(err, failed)),
      },
    );
  };

  const onAssign = (testName, value, remember, onPlaced) => {
    const sampleTypeId = Number(value);
    const type = plan.sampleTypes.find((t) => t.id === sampleTypeId);
    place(
      assign,
      { testName, sampleTypeId, remember },
      `${testName} goes on ${type?.name}`,
      "Could not place the test",
      onPlaced,
    );
  };

  const onMachine = (testName, value, remember, onPlaced) => {
    const modelIds = modelIdsOf([value]).map(Number);
    const name = machineNames(modelIds, plan.machines);
    place(
      assignMachine,
      { testName, modelIds, remember },
      name ? `${testName} runs on ${name}` : `${testName} is run by hand`,
      "Could not save the machine",
      onPlaced,
    );
  };

  const tubeOptions = (plan?.sampleTypes || []).map((type) => ({
    value: String(type.id),
    label: typeLabel(type),
  }));
  const machineOptions = plan?.machines.length ? machineOptionsOf(plan.machines) : [];
  const withoutCode = Object.entries(plan?.testMachines || {}).flatMap(([name, machine]) =>
    machine.withoutCode.length
      ? [`${name} on ${machineNames(machine.withoutCode, plan.machines)}`]
      : [],
  );
  const placing = assign.isPending || assignMachine.isPending;

  const onPrint = () => {
    setError("");
    print.mutate(
      {
        samples: chosen.map((s) => ({ id: s.id, copies: Number(choices[s.id].copies) })),
        ...(reprinting ? { reprintReason: reason.trim() } : {}),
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
    <p>{prepare.isPending ? "Getting the samples…" : null}</p>
  ) : (
    <div className="lbl-print">
      <p className="lbl-print__who">
        <strong>{plan.patient?.name || "Unknown patient"}</strong>
        {plan.patient?.healthId ? ` · ${plan.patient.healthId}` : ""} · Case {plan.caseNo}
      </p>
      {plan.samples.length ? (
        <table className="flow-table lbl-print__table" aria-label="Tubes to label">
          <thead>
            <tr>
              <th scope="col">Sample</th>
              <th scope="col">Print</th>
              <th scope="col">Stickers</th>
            </tr>
          </thead>
          <tbody>
            {plan.samples.map((s) => (
              <tr key={s.id}>
                <th scope="row" className="lbl-print__sample">
                  <span className="lbl-tube">
                    <TubeSwatch hex={s.sampleType.tubeHex} />
                    {s.sampleType.name}
                  </span>
                  <span className="lbl-print__acc">{s.accessionNo}</span>
                  <span className="lbl-print__tests">
                    {s.tests.map((name) => testText(plan, name)).join(", ") ||
                      "No tests on this tube now"}
                  </span>
                  {s.printCount > 0 ? (
                    <span className="lbl-print__printed">Printed {s.printCount}×</span>
                  ) : null}
                </th>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Print ${s.sampleType.name}`}
                    checked={Boolean(choices[s.id]?.print)}
                    onChange={(e) => set(s.id, { print: e.target.checked })}
                  />
                </td>
                <td>
                  <input
                    className="jb-assign lbl-print__copies"
                    aria-label={`Stickers for ${s.sampleType.name}`}
                    inputMode="numeric"
                    maxLength={2}
                    aria-invalid={choices[s.id]?.print && !validCopies(choices[s.id]?.copies)}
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
          you print.
        </p>
      ) : null}
      {plan.unassigned.length ? (
        <div className="lbl-print__assign">
          <p>These tests have no tube set up. Choose where each one goes:</p>
          <ul>
            {plan.unassigned.map((test) => (
              <PlaceTest
                key={test}
                test={test}
                options={tubeOptions}
                placeholder={TUBE_TEXT.placeholder}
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
          <p>
            These tests have no machine. Choose one, or print now and choose later. Until then they
            are not sent to any machine:
          </p>
          <ul>
            {plan.withoutMachine.map((test) => (
              <PlaceTest
                key={test}
                test={test}
                options={machineOptions}
                placeholder={MACHINE_TEXT.placeholder}
                rememberLabel="Use this machine next time"
                onPlace={onMachine}
                busy={placing}
              />
            ))}
          </ul>
        </div>
      ) : null}
      {withoutCode.length ? (
        <p className="bill-dialog__error">
          No analyzer code for {withoutCode.join(", ")}. Start these on the machine by hand, and ask
          the lab admin to add the code.
        </p>
      ) : null}
      <ChangeTest
        legend="Change a test's tube"
        tests={plan.samples.flatMap((sample) =>
          sample.tests.map((name) => ({
            name,
            value: String(sample.sampleType.id),
            now: sample.sampleType.name,
          })),
        )}
        options={tubeOptions}
        text={TUBE_TEXT}
        onPlace={onAssign}
        busy={placing}
      />
      {machineOptions.length ? (
        <ChangeTest
          legend="Change a test's machine"
          tests={Object.entries(plan.testMachines)
            .filter(([, machine]) => machine.source)
            .map(([name, machine]) => ({
              name,
              value:
                machine.modelIds.length > 1 ? "" : String(machine.modelIds[0] ?? NO_MACHINE.id),
              now: machineText(plan, name),
            }))}
          options={machineOptions}
          text={MACHINE_TEXT}
          onPlace={onMachine}
          busy={placing}
        />
      ) : null}
      {notice ? (
        <p className="lbl-print__notice" role="status">
          {notice}
        </p>
      ) : null}
      {reprinting ? (
        <div className="fset__field">
          <label htmlFor={reasonId}>
            Reason for reprinting <span aria-hidden="true">*</span>
          </label>
          <input
            id={reasonId}
            className="jb-assign"
            required
            maxLength={REPRINT_REASON_MAX}
            placeholder="e.g. Label torn, tube changed"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      ) : null}
    </div>
  );

  return (
    <ConfirmModal
      open
      variant="primary"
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
      confirmDisabled={
        !plan || !chosen.length || badCopies || (reprinting && !reason.trim()) || placing
      }
      error={error || null}
      onConfirm={onPrint}
      onCancel={onClose}
    />
  );
}

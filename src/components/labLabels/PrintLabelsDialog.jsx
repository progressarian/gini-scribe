import { useEffect, useId, useState } from "react";
import ConfirmModal from "../ui/ConfirmModal";
import TubeSwatch from "./TubeSwatch";
import { errorOf } from "../billing/format";
import {
  useAssignSampleTest,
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

function UnassignedTest({ test, sampleTypes, onAssign, busy }) {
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
        onChange={(e) => e.target.value && onAssign(test, Number(e.target.value), remember)}
      >
        <option value="">Choose the tube…</option>
        {sampleTypes.map((type) => (
          <option key={type.id} value={type.id}>
            {typeLabel(type)}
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
        Use this tube next time
      </label>
    </li>
  );
}

function MoveTest({ samples, sampleTypes, onAssign, busy }) {
  const testId = useId();
  const typeId = useId();
  const rememberId = useId();
  const placed = samples.flatMap((sample) =>
    sample.tests.map((name) => ({ name, sampleType: sample.sampleType })),
  );
  const [testName, setTestName] = useState("");
  const [target, setTarget] = useState("");
  const [remember, setRemember] = useState(false);
  const current = placed.find((test) => test.name === testName);
  const targets = sampleTypes.filter((type) => type.id !== current?.sampleType.id);
  if (!placed.length) return null;
  const move = () =>
    onAssign(testName, Number(target), remember, () => {
      setTestName("");
      setTarget("");
      setRemember(false);
    });
  return (
    <fieldset className="lbl-print__move">
      <legend>Change a test&apos;s tube</legend>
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
            {placed.map((test) => (
              <option key={`${test.name}-${test.sampleType.id}`} value={test.name}>
                {test.name} — now {test.sampleType.name}
              </option>
            ))}
          </select>
        </div>
        <div className="fset__field">
          <label htmlFor={typeId}>Move to</label>
          <select
            id={typeId}
            className="jb-assign"
            value={target}
            disabled={busy || !testName}
            onChange={(e) => setTarget(e.target.value)}
          >
            <option value="">Choose the tube…</option>
            {targets.map((type) => (
              <option key={type.id} value={type.id}>
                {typeLabel(type)}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className="flow-btn flow-btn-ghost"
          disabled={busy || !testName || !target}
          onClick={move}
        >
          {busy ? "Moving…" : "Move test"}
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
        Also use this tube for this test next time
      </label>
    </fieldset>
  );
}

export default function PrintLabelsDialog({ target, printBlob, onDone, onClose }) {
  const prepare = useSampleLabelPlan();
  const assign = useAssignSampleTest();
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

  const onAssign = (testName, sampleTypeId, remember, onMoved) => {
    setError("");
    setNotice("");
    const type = plan.sampleTypes.find((t) => t.id === sampleTypeId);
    assign.mutate(
      { ref: target, testName, sampleTypeId, remember },
      {
        onSuccess: (next) => {
          load(next);
          onMoved?.();
          setNotice(
            !remember
              ? `${testName} goes on ${type?.name} for this ${target.kind === "case" ? "case" : "order"} only.`
              : next.remembered
                ? `${testName} goes on ${type?.name}, and will next time too.`
                : `${testName} goes on ${type?.name} for now. It is not in the test catalogue, so it could not be saved for next time.`,
          );
        },
        onError: (err) => setError(errorOf(err, "Could not place the test")),
      },
    );
  };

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
                    {s.tests.join(", ") || "No tests on this tube now"}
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
        <p>No tests on this {target.kind === "case" ? "case" : "order"} need a tube yet.</p>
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
              <UnassignedTest
                key={test}
                test={test}
                sampleTypes={plan.sampleTypes}
                onAssign={onAssign}
                busy={assign.isPending}
              />
            ))}
          </ul>
        </div>
      ) : null}
      <MoveTest
        samples={plan.samples}
        sampleTypes={plan.sampleTypes}
        onAssign={onAssign}
        busy={assign.isPending}
      />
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
        !plan || !chosen.length || badCopies || (reprinting && !reason.trim()) || assign.isPending
      }
      error={error || null}
      onConfirm={onPrint}
      onCancel={onClose}
    />
  );
}

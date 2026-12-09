import { useEffect, useId, useState } from "react";
import ConfirmModal from "../ui/ConfirmModal";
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

function UnassignedTest({ test, sampleTypes, onAssign, busy }) {
  const id = useId();
  return (
    <li className="lbl-print__unassigned">
      <label htmlFor={id}>{test}</label>
      <select
        id={id}
        className="jb-assign"
        defaultValue=""
        disabled={busy}
        onChange={(e) => e.target.value && onAssign(test, Number(e.target.value))}
      >
        <option value="">Choose the tube…</option>
        {sampleTypes.map((type) => (
          <option key={type.id} value={type.id}>
            {type.name} ({type.suffix})
          </option>
        ))}
      </select>
    </li>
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

  const onAssign = (testName, sampleTypeId) => {
    setError("");
    assign.mutate(
      { ref: target, testName, sampleTypeId },
      { onSuccess: load, onError: (err) => setError(errorOf(err, "Could not place the test")) },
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
                  {s.sampleType.name}
                  <span className="lbl-print__acc">{s.accessionNo}</span>
                  <span className="lbl-print__tests">{s.tests.join(", ") || "No tests yet"}</span>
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

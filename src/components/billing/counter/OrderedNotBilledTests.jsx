import { useState } from "react";
import CancelTestControl from "../../giniflow/CancelTestControl";
import { useCancelReceptionTest } from "../../../queries/hooks/useGiniflowReception";
import useAuthStore from "../../../stores/authStore";
import { CAPABILITIES, hasCapability } from "../../../../shared/permissions";
import { cancelledText } from "../../../lib/testCancelText.js";
import { CANCEL_STAGE, orderCancelStage } from "../../../../shared/testCancelStages.js";
import { errorOf, rupees } from "../format";

function billState({ bill_no: billNo, due }) {
  if (!billNo) return { tone: "b-amb", label: "Not billed", detail: null };
  if (due > 0) {
    return {
      tone: "b-red",
      label: `${rupees(due)} due`,
      detail: `Billed on ${billNo} — collect the ${rupees(due)} still due on that bill.`,
    };
  }
  return {
    tone: "b-amb",
    label: "Needs checking",
    detail: `On ${billNo}, but not counted as paid for this order — ask an admin to check it.`,
  };
}

function cancelCalls(targets, ordered) {
  const byOrder = new Map();
  for (const test of targets) {
    byOrder.set(test.orderId, [...(byOrder.get(test.orderId) ?? []), test]);
  }
  return [...byOrder].flatMap(([orderId, picked]) => {
    const whole = ordered.filter((test) => test.orderId === orderId).length === picked.length;
    return whole ? [{ orderId }] : picked.map((test) => ({ orderId, testId: test.testId }));
  });
}

const sampleTaken = (tests) =>
  tests.some((test) => orderCancelStage(test) === CANCEL_STAGE.request);

export default function OrderedNotBilledTests({ tests, ordered = [], patientName, onChanged }) {
  const role = useAuthStore((state) => state.currentDoctor?.role);
  const cancel = useCancelReceptionTest();
  const [message, setMessage] = useState(null);
  const [error, setError] = useState(null);
  if (!tests?.length) return null;

  const canCancel = hasCapability(role, CAPABILITIES.GINIFLOW_TEST_CANCEL);
  const liveOf = (name) => ordered.filter((test) => test.name === name);
  const anyUnbilled = tests.some((entry) => !entry.bill_no);
  const everyLive = tests.flatMap((entry) => liveOf(entry.test));

  const run = async (targets, what, body, done) => {
    setMessage(null);
    setError(null);
    const refunds = [];
    try {
      for (const call of cancelCalls(targets, ordered)) {
        const result = await cancel.mutateAsync({ ...call, ...body });
        refunds.push(...(result?.refunds || []));
      }
      done();
      setMessage(cancelledText(`${what} cancelled for ${patientName}`, { refunds }));
    } catch (e) {
      setError(errorOf(e, `${what} could not be cancelled`));
    } finally {
      onChanged?.();
    }
  };

  return (
    <section className="bc-card bc-unbilled" aria-label="Ordered tests not on this bill">
      <header className="bc-unbilled__head">
        <h3 className="bc-card__title">
          Ordered tests not on this bill
          <span className="badge b-amb">{tests.length}</span>
        </h3>
        {canCancel && everyLive.length > 1 && (
          <CancelTestControl
            what={`all ${tests.length} tests`}
            label={`Cancel all ${tests.length} tests`}
            busy={cancel.isPending}
            sampleTaken={sampleTaken(everyLive)}
            patient={patientName}
            onCancel={(body, done) => run(everyLive, `All ${tests.length} tests`, body, done)}
          />
        )}
      </header>
      <p className="bc-hint">
        The lab holds these tests until they are paid.
        {anyUnbilled && (
          <>
            {" "}
            Add the unbilled ones with <strong>Add Service/Test</strong>, or cancel any the patient
            will not take.
          </>
        )}{" "}
        Removing a line from the bill does not cancel the test.
      </p>
      {message && (
        <div className="bc-note" role="status">
          {message}
        </div>
      )}
      {error && (
        <div className="bc-err" role="alert">
          {error}
        </div>
      )}
      <ul className="bc-unbilled__list">
        {tests.map((entry) => {
          const live = liveOf(entry.test);
          const state = billState(entry);
          return (
            <li key={entry.test} className="bc-unbilled__row">
              <div className="bc-unbilled__test">
                <span className="bc-unbilled__name">{entry.test}</span>
                <span className={`badge ${state.tone}`}>{state.label}</span>
                {state.detail && <span className="bc-unbilled__detail">{state.detail}</span>}
              </div>
              {canCancel && live.length > 0 && (
                <CancelTestControl
                  compact
                  what={entry.test}
                  busy={cancel.isPending}
                  sampleTaken={sampleTaken(live)}
                  patient={patientName}
                  onCancel={(body, done) => run(live, entry.test, body, done)}
                />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

import { useState } from "react";
import CancelTestControl from "../../giniflow/CancelTestControl";
import { useCancelReceptionTest } from "../../../queries/hooks/useGiniflowReception";
import useAuthStore from "../../../stores/authStore";
import { CAPABILITIES, hasCapability } from "../../../../shared/permissions";
import { cancelledText } from "../../../lib/testCancelText.js";
import { CANCEL_STAGE, orderCancelStage } from "../../../../shared/testCancelStages.js";
import { errorOf, rupees } from "../format";

function whyNotBilled({ bill_no: billNo, due }) {
  if (!billNo) return "Not on any bill — add it to this bill with Add Service/Test.";
  if (due > 0) return `Billed on ${billNo} — collect the ${rupees(due)} still due on that bill.`;
  return `On ${billNo}, but not counted as paid for this order — ask an admin to check it.`;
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
    <section className="bc-card" aria-label="Ordered tests not on this bill">
      <h3 className="bc-card__title">
        Ordered tests not on this bill<span className="grp-split">{tests.length}</span>
      </h3>
      <div className="bc-hint">
        These tests were ordered on the floor and are still unpaid, so the lab will hold them until
        they are paid. If the patient will not take a test, cancel it — removing a line from the
        bill does not cancel the test.
      </div>
      {message && (
        <div className="bc-hint" role="status">
          {message}
        </div>
      )}
      {error && (
        <div className="bc-err" role="alert">
          {error}
        </div>
      )}
      <ul className="bc-results">
        {tests.map((entry) => {
          const live = liveOf(entry.test);
          return (
            <li key={entry.test} className="bc-result">
              <span className="bc-result__name">{entry.test}</span>
              <span className="bc-result__meta">{whyNotBilled(entry)}</span>
              {canCancel && live.length > 0 && (
                <CancelTestControl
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
    </section>
  );
}

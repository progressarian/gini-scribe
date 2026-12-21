import { useState } from "react";
import ConfirmModal from "../../ui/ConfirmModal";
import Dropdown from "../../ui/Dropdown";
import {
  useAnalyzerBench,
  useAnalyzerSends,
  useSendOrderAgain,
} from "../../../queries/hooks/useLabAnalyzers";
import { ORDER_SEND_PROBLEM, ORDER_SEND_STATUS } from "../../../../shared/labBridge";
import { errorOf } from "../../billing/format";
import { istToday, time } from "./analyzerDisplay";

const STATUS = {
  [ORDER_SEND_STATUS.WAITING]: { label: "Waiting to send", tone: "warn" },
  [ORDER_SEND_STATUS.SENT]: { label: "Sent to machine", tone: "ok" },
  [ORDER_SEND_STATUS.FAILED]: { label: "Not sent", tone: "crit" },
  [ORDER_SEND_STATUS.EXPIRED]: { label: "Not sent in time", tone: "crit" },
  [ORDER_SEND_STATUS.CANCELLED]: { label: "Tests cancelled", tone: "warn" },
};

const PROBLEM = {
  [ORDER_SEND_PROBLEM.NO_ANSWER]:
    "The machine did not answer. Check that Host Communication is on and the cable is connected.",
  [ORDER_SEND_PROBLEM.BUSY]: "The machine stayed busy.",
  [ORDER_SEND_PROBLEM.REFUSED]: "The machine refused the message. Check the line speed and parity.",
  [ORDER_SEND_PROBLEM.PORT_CLOSED]: "The port on the lab PC is not open.",
  [ORDER_SEND_PROBLEM.OTHER]: "The lab PC could not send it. See the log in Gini Lab Bridge.",
};

const NOT_SENT = [ORDER_SEND_STATUS.WAITING, ORDER_SEND_STATUS.FAILED, ORDER_SEND_STATUS.EXPIRED];
const isNotSent = (send) => NOT_SENT.includes(send.status);

function resultsLabel({ resultsIn, hostCodes }) {
  return resultsIn < hostCodes.length
    ? `${resultsIn} of ${hostCodes.length} results received`
    : "Results received";
}

function SendStatus({ send }) {
  const { label, tone } = STATUS[send.status];
  const tries = send.attempts === 1 ? "1 try" : `${send.attempts} tries`;
  return (
    <>
      <span className={`arv-flag arv-flag--${tone}`}>
        {send.resultsIn ? resultsLabel(send) : label}
      </span>
      {send.sentAt ? <div className="arv-muted">Sent {time(send.sentAt)}</div> : null}
      {isNotSent(send) && send.problem ? (
        <div className="arv-alarm">
          {PROBLEM[send.problem]} ({tries})
        </div>
      ) : null}
    </>
  );
}

export default function AnalyzerSendsView({ onToast }) {
  const [date, setDate] = useState(istToday());
  const [analyzerId, setAnalyzerId] = useState("");
  const [only, setOnly] = useState("");
  const [confirm, setConfirm] = useState(null);
  const [error, setError] = useState("");
  const { data: bench = [] } = useAnalyzerBench();
  const { data, isLoading, isError, refetch } = useAnalyzerSends({ analyzerId, date });
  const again = useSendOrderAgain();
  const sends = data?.sends || [];
  const rows = only ? sends.filter(isNotSent) : sends;

  const ask = (send) => {
    setError("");
    setConfirm(send);
  };

  const onSendAgain = () =>
    again.mutate(confirm.id, {
      onSuccess: () => {
        onToast?.(`${confirm.accession} is being sent to ${confirm.analyzerName} again`);
        setConfirm(null);
      },
      onError: (err) => setError(errorOf(err, "Could not send the order again")),
    });

  return (
    <section aria-label="Orders sent to machines">
      <p className="op-intro">
        Printing a label sends the tube&apos;s tests to its machine. Adding a test sends nothing
        until the label is printed again.
      </p>
      <div className="op-filters">
        <label className="op-date">
          Day
          <input
            className="op-input"
            type="date"
            value={date}
            max={istToday()}
            onChange={(e) => setDate(e.target.value || istToday())}
          />
        </label>
        <Dropdown
          ariaLabel="Analyzer"
          value={analyzerId}
          options={[
            { value: "", label: "All analyzers" },
            ...bench.map((a) => ({ value: String(a.id), label: a.name })),
          ]}
          onChange={setAnalyzerId}
        />
        <Dropdown
          ariaLabel="Order status"
          value={only}
          options={[
            { value: "", label: `All orders (${sends.length})` },
            { value: "not_sent", label: `Not sent yet (${sends.filter(isNotSent).length})` },
          ]}
          onChange={setOnly}
        />
      </div>
      {isLoading ? (
        <div className="empty-note">Loading orders…</div>
      ) : isError ? (
        <div className="empty-note">
          Could not load the orders.{" "}
          <button type="button" className="st-btn st-btn-g" onClick={() => refetch()}>
            Try again
          </button>
        </div>
      ) : !rows.length ? (
        <div className="empty-note">
          {only
            ? "Every order on this day reached its machine."
            : "No printed label sent an order to a machine on this day. This needs Gini Lab Bridge 0.7.0 or later in Live mode, and the analyzer set to Host query in Settings → Lab → Analyzers."}
        </div>
      ) : (
        <div className="ltablewrap">
          <table className="op-table arv-table" aria-label="Orders sent to machines">
            <thead>
              <tr>
                <th scope="col">Printed</th>
                <th scope="col">Tube</th>
                <th scope="col">Patient</th>
                <th scope="col">Machine</th>
                <th scope="col">Tests</th>
                <th scope="col">Status</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((send) => (
                <tr key={send.id}>
                  <td>
                    {time(send.requestedAt)}
                    {send.requestedBy ? <div className="arv-muted">{send.requestedBy}</div> : null}
                  </td>
                  <td className="arv-tube-no">{send.accession}</td>
                  <td>
                    {send.patient?.name || "—"}
                    {send.patient ? (
                      <div className="arv-muted">Health ID {send.patient.healthId || "—"}</div>
                    ) : null}
                  </td>
                  <td>{send.analyzerName}</td>
                  <td>
                    {send.tests.join(", ") || "—"}
                    <div className="arv-muted">Codes {send.hostCodes.join(", ")}</div>
                  </td>
                  <td>
                    <SendStatus send={send} />
                  </td>
                  <td>
                    {send.status === ORDER_SEND_STATUS.CANCELLED ? (
                      "—"
                    ) : (
                      <button
                        type="button"
                        className="st-btn st-btn-g"
                        aria-label={`Send ${send.accession} to ${send.analyzerName} again`}
                        onClick={() => ask(send)}
                      >
                        Send again
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data?.more ? (
        <p className="op-intro">
          Showing the latest {sends.length} orders. Pick one analyzer to see fewer.
        </p>
      ) : null}
      <ConfirmModal
        open={Boolean(confirm)}
        variant="primary"
        title="Send this order again?"
        message={
          confirm ? (
            <>
              <p>
                <strong>{confirm.patient?.name || "Unknown patient"}</strong>
                {confirm.patient?.healthId ? ` · Health ID ${confirm.patient.healthId}` : ""} ·{" "}
                <span className="arv-tube-no">Tube {confirm.accession}</span>
              </p>
              <p>
                {confirm.analyzerName} gets the tests now on this tube that have no result yet. If
                it is already running this tube, a test could run twice.
              </p>
            </>
          ) : null
        }
        error={error}
        confirmLabel={again.isPending ? "Sending…" : "Send again"}
        busy={again.isPending}
        onConfirm={onSendAgain}
        onCancel={() => setConfirm(null)}
      />
    </section>
  );
}

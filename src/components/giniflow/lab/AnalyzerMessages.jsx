import { useState } from "react";
import ConfirmModal from "../../ui/ConfirmModal";
import InfoTip from "../../ui/InfoTip";
import {
  useAnalyzerMessages,
  useResolveAnalyzerMessage,
  useRetryAnalyzerMessage,
} from "../../../queries/hooks/useLabAnalyzers";
import FixMessageDialog from "./FixMessageDialog";
import ReasonField from "./ReasonField";
import { time } from "./analyzerDisplay";

const errorOf = (e, fallback) => e?.response?.data?.error || fallback;

const STATUS_LABEL = {
  unreadable: "Could not be read",
  failed: "Failed to save",
};

export default function AnalyzerMessages({ onToast }) {
  const { data } = useAnalyzerMessages();
  const retry = useRetryAnalyzerMessage();
  const resolve = useResolveAnalyzerMessage();
  const [handling, setHandling] = useState(null);
  const [fixing, setFixing] = useState(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const messages = data || [];
  if (!messages.length) return null;
  const busy = retry.isPending || resolve.isPending;

  const onRetry = async (message) => {
    try {
      await retry.mutateAsync(message.id);
      onToast?.(`Message from ${message.analyzer} processed. Its results are in the list below.`);
    } catch (e) {
      onToast?.(errorOf(e, "The message could not be retried. Try again."));
    }
  };

  const close = () => {
    setHandling(null);
    setNote("");
    setError("");
  };

  const onResolve = async () => {
    setError("");
    try {
      await resolve.mutateAsync({ id: handling.id, note: note.trim() });
      onToast?.("Message marked as handled.");
      close();
    } catch (e) {
      setError(errorOf(e, "The message could not be marked as handled. Try again."));
    }
  };

  return (
    <section className="arv-unmatched" aria-label="Analyzer messages that need attention">
      <div className="arv-unmatched__head">
        <h3>Messages that need attention ({messages.length})</h3>
        <InfoTip label="messages that need attention">
          These came from an analyzer but did not become results. Scribe fixes wrong dates and
          retries failed messages by itself every few minutes. To do it now, press Retry. If it
          still fails, or the message could not be read, press Fix values and correct or type them
          from the analyzer screen or printout. Fixed values still wait for review.
        </InfoTip>
      </div>
      <ul className="arv-messages">
        {messages.map((message) => (
          <li key={message.id} className="arv-message">
            <div className="arv-message__head">
              <span className="arv-flag arv-flag--crit">{STATUS_LABEL[message.status]}</span>
              <strong>{message.analyzer}</strong>
              <span className="arv-muted">
                {time(message.receivedAt)}
                {message.barcode ? ` · tube ${message.barcode}` : ""}
                {message.values ? ` · ${message.values} values` : ""}
              </span>
            </div>
            <p className="arv-alarm">{message.reason || "No reason was recorded"}</p>
            {message.rawText ? (
              <details>
                <summary>What the analyzer sent</summary>
                <pre className="arv-raw">{message.rawText}</pre>
              </details>
            ) : null}
            <div className="arv-message__actions">
              {message.status === "failed" ? (
                <button
                  type="button"
                  className="st-btn st-btn-g"
                  disabled={busy}
                  onClick={() => onRetry(message)}
                >
                  {retry.isPending && retry.variables === message.id ? "Retrying…" : "Retry"}
                </button>
              ) : null}
              {message.listenOnly ? null : (
                <button
                  type="button"
                  className="st-btn st-btn-g"
                  disabled={busy}
                  onClick={() => setFixing(message.id)}
                >
                  Fix values
                </button>
              )}
              <button
                type="button"
                className="st-btn st-btn-g"
                disabled={busy}
                onClick={() => setHandling(message)}
              >
                Mark handled
              </button>
            </div>
          </li>
        ))}
      </ul>
      {fixing ? (
        <FixMessageDialog id={fixing} onClose={() => setFixing(null)} onToast={onToast} />
      ) : null}
      {handling ? (
        <ConfirmModal
          open
          title={`Mark the message from ${handling.analyzer} as handled?`}
          confirmLabel={resolve.isPending ? "Saving…" : "Mark handled"}
          variant="brand"
          busy={resolve.isPending}
          confirmDisabled={note.trim().length < 3}
          error={error || null}
          onConfirm={onResolve}
          onCancel={close}
          message={
            <ReasonField
              label="What was done with these values (required)"
              value={note}
              onChange={setNote}
              placeholder="e.g. Values entered by hand from the analyzer printout"
            >
              <span className="arv-muted">
                The message leaves this list. The note is saved with it and cannot be undone.
              </span>
            </ReasonField>
          }
        />
      ) : null}
    </section>
  );
}

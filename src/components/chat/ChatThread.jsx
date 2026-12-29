import { MessageSquare } from "lucide-react";
import LoadFailed from "../billing/reportView/LoadFailed";
import LoadingRows from "../giniflow/LoadingRows";
import { LabEmpty } from "../giniflow/lab/LabSection";
import { dayLabelOf, groupByDay } from "./chatText";
import useThreadScroll from "./useThreadScroll";

export default function ChatThread({
  messages,
  loading,
  error,
  onRetry,
  hasOlder,
  fetchingOlder,
  onOlder,
  emptyTitle,
  renderMessage,
}) {
  const { ref, onScroll, loadOlder, keepAtEnd } = useThreadScroll({
    messages,
    hasOlder,
    fetchingOlder,
    onOlder,
  });
  return (
    <div
      className="chat-thread"
      ref={ref}
      onScroll={onScroll}
      onLoadCapture={keepAtEnd}
      role="log"
      aria-label="Messages"
      tabIndex={0}
    >
      {loading ? (
        <LoadingRows label="Loading the conversation" type="thread" rows={5} />
      ) : error && !messages.length ? (
        <LoadFailed title="Unable to load this conversation" error={error} onRetry={onRetry} />
      ) : !messages.length ? (
        <LabEmpty icon={MessageSquare} title={emptyTitle} />
      ) : (
        <>
          {hasOlder ? (
            <button
              type="button"
              className="station-bar-btn chat-thread__older"
              disabled={fetchingOlder}
              onClick={loadOlder}
            >
              {fetchingOlder ? "Loading older messages…" : "Load older messages"}
            </button>
          ) : (
            <p className="chat-thread__start">Start of conversation</p>
          )}
          {groupByDay(messages).map((group) => (
            <section key={group.messages[0].id} className="chat-thread__day" aria-label={group.day}>
              <p className="chat-day">
                <span title={group.day}>{dayLabelOf(group.messages[0].created_at)}</span>
              </p>
              {group.messages.map(renderMessage)}
            </section>
          ))}
        </>
      )}
    </div>
  );
}

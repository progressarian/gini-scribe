import { useMemo } from "react";
import { ImageIcon, Zap } from "lucide-react";
import { useGenieThread } from "../../queries/hooks/useGenieChats";
import MessageText from "../ui/MessageText";
import ChatBubble from "./ChatBubble";
import ChatHeader from "./ChatHeader";
import ChatThread from "./ChatThread";
import { timeOf } from "./chatText";
import { actionLabels, patientName } from "./genieText";

function GenieMessage({ message }) {
  if (message.role === "system") {
    return (
      <p className="chat-day">
        <span>{message.content}</span>
      </p>
    );
  }
  const fromPatient = message.role === "user";
  const labels = actionLabels(message.actions);
  const shown = /^https?:\/\//.test(message.image_uri || "");
  return (
    <ChatBubble
      side={fromPatient ? "out" : "in"}
      meta={`${fromPatient ? "Patient" : "Genie"} · ${timeOf(message.created_at)}`}
    >
      {message.image_uri && shown ? (
        <img className="chat-msg__image" src={message.image_uri} alt="Sent in the chat" />
      ) : null}
      {message.image_uri && !shown ? (
        <p className="chat-msg__file">
          <ImageIcon size={14} aria-hidden="true" /> Image attachment
        </p>
      ) : null}
      {message.content ? <MessageText text={message.content} /> : null}
      {labels.length ? (
        <ul className="chat-msg__actions" aria-label="Actions taken by Genie">
          {labels.map((label, index) => (
            <li key={`${label}-${index}`}>
              <Zap size={11} aria-hidden="true" /> {label}
            </li>
          ))}
        </ul>
      ) : null}
    </ChatBubble>
  );
}

export default function GenieThread({ patient, onBack }) {
  const thread = useGenieThread(patient.id);
  const messages = useMemo(
    () => [...(thread.data?.pages ?? [])].reverse().flatMap((page) => page.messages),
    [thread.data],
  );
  return (
    <>
      <ChatHeader
        name={patientName(patient)}
        detail={patient.gini_patient_id ? `File ${patient.gini_patient_id}` : "No file number"}
        note="Read only"
        onBack={onBack}
      />
      <ChatThread
        messages={messages}
        loading={thread.isLoading}
        error={thread.error}
        onRetry={thread.refetch}
        hasOlder={thread.hasNextPage}
        fetchingOlder={thread.isFetchingNextPage}
        onOlder={thread.fetchNextPage}
        emptyTitle="No Genie chat for this patient yet"
        renderMessage={(message) => <GenieMessage key={message.id} message={message} />}
      />
    </>
  );
}

import { TriangleAlert } from "lucide-react";
import ChatBubble from "../chat/ChatBubble";
import { timeOf } from "../chat/chatText";
import AttachmentBubble from "./AttachmentBubble";
import SideEffectResolve from "./SideEffectResolve";

export default function InboxMessage({
  message,
  conversationId,
  senderLabel,
  patientName,
  onOpenFile,
}) {
  const fromTeam = message.direction === "inbound";
  const sideEffect = message.message_type === "side_effect_log";
  const sender = message.sender_name || (fromTeam ? senderLabel : "Patient");
  const time = timeOf(message.created_at);
  return (
    <ChatBubble
      side={fromTeam ? "out" : "in"}
      alert={sideEffect}
      meta={
        !fromTeam && sender === patientName ? (
          <>
            <span className="sr-only">{sender} </span>
            {time}
          </>
        ) : (
          `${sender} · ${time}`
        )
      }
    >
      {sideEffect ? (
        <p className="inbox-flag">
          <TriangleAlert size={12} aria-hidden="true" /> Side effect · follow up
        </p>
      ) : null}
      {message.attachment_path ? (
        <AttachmentBubble message={message} conversationId={conversationId} onOpen={onOpenFile} />
      ) : null}
      {message.message ? <p className="chat-msg__text">{message.message}</p> : null}
      {sideEffect && message.side_effect_id && !message.team_only && !fromTeam ? (
        <SideEffectResolve
          sideEffectId={message.side_effect_id}
          conversationId={conversationId}
          resolved={/status:\s*resolved/i.test(message.message || "")}
        />
      ) : null}
    </ChatBubble>
  );
}

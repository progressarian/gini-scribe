import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import { qk } from "../../queries/keys";
import { flattenThread, useThreadMessages } from "../../queries/hooks/useThreadMessages";
import ChatHeader from "../chat/ChatHeader";
import ChatThread from "../chat/ChatThread";
import InboxMessage from "./InboxMessage";
import ReplyBox from "./ReplyBox";
import { patientDetailOf, patientNameOf } from "./conversationText";
import useReply from "./useReply";

function PatientDetail({ conversation }) {
  const phone = conversation.patient?.phone;
  if (!phone) return patientDetailOf(conversation);
  return (
    <a className="chat-head__tel" href={`tel:${phone}`} aria-label={`Call ${phone}`}>
      {phone}
    </a>
  );
}

export default function InboxThread({
  role,
  conversation,
  senderLabel,
  senderName,
  draft,
  onDraft,
  onOpenFile,
  onBack,
}) {
  const queryClient = useQueryClient();
  const thread = useThreadMessages(conversation.id);
  const messages = flattenThread(thread.data?.pages);
  const name = patientNameOf(conversation);
  const reply = useReply({ conversation, patientName: name, senderName, draft, onDraft });

  useEffect(() => {
    api
      .post(`/api/conversations/${conversation.id}/read`)
      .catch(() => {})
      .finally(() => queryClient.invalidateQueries({ queryKey: qk.messages.conversations(role) }));
  }, [conversation.id, messages.length, queryClient, role]);

  return (
    <>
      <ChatHeader
        name={name}
        detail={<PatientDetail conversation={conversation} />}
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
        emptyTitle="No messages in this chat yet"
        renderMessage={(message) => (
          <InboxMessage
            key={message.id}
            message={message}
            conversationId={conversation.id}
            senderLabel={senderLabel}
            patientName={name}
            onOpenFile={onOpenFile}
          />
        )}
      />
      <ReplyBox reply={reply} patientName={name} senderLabel={senderLabel} />
    </>
  );
}

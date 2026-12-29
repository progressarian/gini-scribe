import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Inbox, Plus, RefreshCw, SearchX } from "lucide-react";
import { useConversations } from "../queries/hooks/useConversations";
import { qk } from "../queries/keys";
import LoadFailed from "../components/billing/reportView/LoadFailed";
import ChatLayout from "../components/chat/ChatLayout";
import ChatListItem from "../components/chat/ChatListItem";
import { recentOf } from "../components/chat/chatText";
import Ico from "../components/giniflow/Ico";
import LoadingRows from "../components/giniflow/LoadingRows";
import StationBar from "../components/giniflow/StationBar";
import { LabEmpty } from "../components/giniflow/lab/LabSection";
import InboxThread from "../components/inbox/InboxThread";
import NewChatDialog from "../components/inbox/NewChatDialog";
import { patientDetailOf, patientNameOf } from "../components/inbox/conversationText";
import useInboxLive from "../components/inbox/useInboxLive";
import SearchBox from "../components/ui/SearchBox";
import PdfViewerModal from "../components/visit/PdfViewerModal";
import "../styles/flow.css";
import "../styles/giniflow-station.css";
import "../components/giniflow/lab/labRoom.css";
import "./flow/FlowSettings.css";
import "./billing/billing.css";
import "./billing/billingUi.css";
import "../components/billing/reportView/reports.css";
import "../components/billing/reportView/listTable.css";
import "../components/inbox/inbox.css";

const NO_CONVERSATIONS = [];
const NO_DRAFT = { text: "", files: [] };

const matches = (conversation, search) =>
  [
    conversation.last_message_preview,
    conversation.patient_id,
    conversation.patient?.name,
    conversation.patient?.phone,
  ]
    .filter(Boolean)
    .some((value) => String(value).toLowerCase().includes(search));

const previewOf = (conversation) =>
  conversation.last_message_preview &&
  `${conversation.last_sender === "patient" ? "" : "You: "}${conversation.last_message_preview}`;

function useLinkedConversation(conversations, onFound) {
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    const wanted = params.get("conversation");
    const patient = params.get("patient");
    if (!conversations.length || (!wanted && !patient)) return;
    const found = conversations.find((c) =>
      wanted
        ? String(c.id) === wanted
        : String(c.patient?.gini_patient_id || "") === patient || String(c.patient_id) === patient,
    );
    if (!found) return;
    onFound(found.id);
    const next = new URLSearchParams(params);
    next.delete("conversation");
    next.delete("patient");
    setParams(next, { replace: true });
  }, [conversations, params, setParams]);
}

function ConversationList({ inbox, rows, search, activeId, senderLabel, onOpen, onClear }) {
  if (inbox.isLoading)
    return <LoadingRows label="Loading the messages" type="chat" page rows={6} />;
  if (inbox.isError && !inbox.data) {
    return (
      <LoadFailed title="Unable to load the inbox" error={inbox.error} onRetry={inbox.refetch} />
    );
  }
  if (!rows.length) {
    return search ? (
      <LabEmpty
        icon={SearchX}
        title="No chats found"
        action={{ label: "Clear search", onClick: onClear }}
      >
        No conversation matches this search.
      </LabEmpty>
    ) : (
      <LabEmpty icon={Inbox} title="No messages yet">
        Messages sent to {senderLabel} appear here.
      </LabEmpty>
    );
  }
  return (
    <ul className="chat-list__items">
      {rows.map((conversation) => (
        <ChatListItem
          key={conversation.id}
          name={patientNameOf(conversation)}
          detail={patientDetailOf(conversation)}
          when={recentOf(conversation.last_message_at)}
          preview={previewOf(conversation)}
          unread={conversation.team_unread_count || 0}
          selected={conversation.id === activeId}
          onOpen={() => onOpen(conversation.id)}
        />
      ))}
    </ul>
  );
}

export default function RoleInboxPage({
  role,
  title,
  icon = Inbox,
  senderLabel,
  defaultSenderName,
}) {
  const queryClient = useQueryClient();
  const inbox = useConversations(role);
  const conversations = inbox.data ?? NO_CONVERSATIONS;
  const [activeId, setActiveId] = useState(null);
  const [search, setSearch] = useState("");
  const [viewer, setViewer] = useState(null);
  const [starting, setStarting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const drafts = useRef({});

  useLinkedConversation(conversations, setActiveId);
  useInboxLive(role, activeId);

  const active = useMemo(
    () => conversations.find((c) => c.id === activeId) ?? null,
    [conversations, activeId],
  );
  const term = search.trim().toLowerCase();
  const rows = term ? conversations.filter((c) => matches(c, term)) : conversations;
  const unread = conversations.reduce((sum, c) => sum + (c.team_unread_count || 0), 0);

  const refresh = async () => {
    setRefreshing(true);
    await queryClient.invalidateQueries({ queryKey: qk.messages.conversations(role) });
    setRefreshing(false);
  };

  return (
    <div className="gf lab-room brpt blist">
      <StationBar
        icon={<Ico as={icon} size={16} />}
        title={title}
        sub="Messages from patients on the Genie app"
        showStations={false}
        tools={
          <>
            <SearchBox
              value={search}
              onChange={setSearch}
              placeholder="Search by name, phone or message"
              label="Search conversations"
              alwaysOpen
            />
            <button
              type="button"
              className="station-bar-btn"
              disabled={refreshing}
              onClick={refresh}
            >
              <Ico as={RefreshCw} />
              {refreshing ? "Refreshing…" : "Refresh"}
            </button>
            <button
              type="button"
              className="station-bar-btn station-bar-btn--primary"
              onClick={() => setStarting(true)}
            >
              <Ico as={Plus} /> New chat
            </button>
          </>
        }
      />
      <ChatLayout
        listTitle="Conversations"
        listDetail={inbox.data ? `${unread} unread · ${conversations.length} patients` : ""}
        open={Boolean(active)}
        hint="Pick a patient on the left to read and reply."
        list={
          <ConversationList
            inbox={inbox}
            rows={rows}
            search={term}
            activeId={activeId}
            senderLabel={senderLabel}
            onOpen={setActiveId}
            onClear={() => setSearch("")}
          />
        }
      >
        {active ? (
          <InboxThread
            key={active.id}
            role={role}
            conversation={active}
            senderLabel={senderLabel}
            senderName={defaultSenderName || senderLabel}
            draft={drafts.current[active.id] ?? NO_DRAFT}
            onDraft={(change) => {
              drafts.current[active.id] = {
                ...(drafts.current[active.id] ?? NO_DRAFT),
                ...change,
              };
            }}
            onOpenFile={setViewer}
            onBack={() => setActiveId(null)}
          />
        ) : null}
      </ChatLayout>
      {starting ? (
        <NewChatDialog
          role={role}
          onClose={() => setStarting(false)}
          onStarted={(id) => {
            setStarting(false);
            setSearch("");
            setActiveId(id);
          }}
        />
      ) : null}
      {viewer ? <PdfViewerModal src={viewer} onClose={() => setViewer(null)} /> : null}
    </div>
  );
}

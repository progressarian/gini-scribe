import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Bot, MessageSquare, RefreshCw, SearchX } from "lucide-react";
import { genieChatKeys, useGenieChatList } from "../queries/hooks/useGenieChats";
import LoadFailed from "../components/billing/reportView/LoadFailed";
import ChatLayout from "../components/chat/ChatLayout";
import ChatListItem from "../components/chat/ChatListItem";
import GenieThread from "../components/chat/GenieThread";
import { recentOf } from "../components/chat/chatText";
import { patientName } from "../components/chat/genieText";
import Ico from "../components/giniflow/Ico";
import LoadingRows from "../components/giniflow/LoadingRows";
import StationBar from "../components/giniflow/StationBar";
import { LabEmpty } from "../components/giniflow/lab/LabSection";
import SearchBox from "../components/ui/SearchBox";
import "../styles/flow.css";
import "../styles/giniflow-station.css";
import "../components/giniflow/lab/labRoom.css";
import "../components/billing/reportView/reports.css";
import "../components/billing/reportView/listTable.css";

const patientsText = (count) => (count === 1 ? "1 patient" : `${count} patients`);

function PatientList({ chats, rows, total, search, activeId, onOpen, onClear }) {
  if (chats.isLoading) return <LoadingRows label="Loading the chats" type="chat" page rows={6} />;
  if (chats.isError && !rows.length) {
    return (
      <LoadFailed title="Unable to load the chats" error={chats.error} onRetry={chats.refetch} />
    );
  }
  if (!rows.length) {
    return search ? (
      <LabEmpty
        icon={SearchX}
        title="No chats found"
        action={{ label: "Clear search", onClick: onClear }}
      >
        No patient matches this search.
      </LabEmpty>
    ) : (
      <LabEmpty icon={MessageSquare} title="No chats yet">
        No patient has chatted with Genie yet.
      </LabEmpty>
    );
  }
  return (
    <>
      <ul className="chat-list__items">
        {rows.map((patient) => (
          <ChatListItem
            key={patient.id}
            name={patientName(patient)}
            detail={[
              patient.gini_patient_id ? `File ${patient.gini_patient_id}` : null,
              `${patient.msg_count} messages`,
            ]
              .filter(Boolean)
              .join(" · ")}
            when={recentOf(patient.last_at)}
            preview={patient.last_preview}
            selected={patient.id === activeId}
            onOpen={() => onOpen(patient)}
          />
        ))}
      </ul>
      <p className="chat-list__more">
        {chats.hasNextPage ? (
          <button
            type="button"
            className="station-bar-btn"
            disabled={chats.isFetchingNextPage}
            onClick={() => chats.fetchNextPage()}
          >
            {chats.isFetchingNextPage
              ? "Loading…"
              : `Load more (${Math.max(0, total - rows.length)} more)`}
          </button>
        ) : (
          `Showing all ${total}`
        )}
      </p>
    </>
  );
}

export default function GenieChatsPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [asked, setAsked] = useState("");
  const [active, setActive] = useState(null);
  const chats = useGenieChatList(asked);

  useEffect(() => {
    const timer = setTimeout(() => setAsked(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const rows = (chats.data?.pages ?? []).flatMap((page) => page?.rows ?? []);
  const total = chats.data?.pages?.[0]?.total ?? 0;

  return (
    <div className="gf lab-room brpt blist">
      <StationBar
        icon={<Ico as={Bot} size={16} />}
        title="Genie chats"
        sub="What patients asked the Genie assistant"
        showStations={false}
        tools={
          <>
            <SearchBox
              value={search}
              onChange={setSearch}
              placeholder="Search by name or file number"
              label="Search chats"
              alwaysOpen
            />
            <button
              type="button"
              className="station-bar-btn"
              disabled={chats.isFetching}
              onClick={() => queryClient.invalidateQueries({ queryKey: genieChatKeys.all })}
            >
              <Ico as={RefreshCw} />
              {chats.isFetching ? "Refreshing…" : "Refresh"}
            </button>
          </>
        }
      />
      <ChatLayout
        listTitle="Patients"
        listDetail={chats.data ? patientsText(total) : ""}
        open={Boolean(active)}
        hint="Pick a patient on the left to read their chat with Genie."
        list={
          <PatientList
            chats={chats}
            rows={rows}
            total={total}
            search={asked}
            activeId={active?.id}
            onOpen={setActive}
            onClear={() => setSearch("")}
          />
        }
      >
        {active ? (
          <GenieThread key={active.id} patient={active} onBack={() => setActive(null)} />
        ) : null}
      </ChatLayout>
    </div>
  );
}

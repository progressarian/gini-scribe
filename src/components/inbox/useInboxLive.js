import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { genieSupabase, hasGenieRealtime } from "../../lib/genieSupabase";
import { qk } from "../../queries/keys";

const POLL_MS = 5000;

export default function useInboxLive(role, activeId) {
  const queryClient = useQueryClient();
  useEffect(() => {
    const refetchInbox = () =>
      queryClient.invalidateQueries({ queryKey: qk.messages.conversations(role) });
    const refetchActive = () => {
      if (activeId)
        queryClient.invalidateQueries({ queryKey: qk.messages.conversationMessages(activeId) });
    };

    if (hasGenieRealtime && genieSupabase) {
      const channel = genieSupabase
        .channel(`scribe-team-inbox:${role}`)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "patient_messages" },
          ({ new: row }) => {
            if (row?.conversation_id === activeId) refetchActive();
            refetchInbox();
          },
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "conversations" },
          refetchInbox,
        )
        .subscribe();
      return () => {
        genieSupabase.removeChannel(channel);
      };
    }

    const timer = setInterval(() => {
      refetchInbox();
      refetchActive();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [queryClient, role, activeId]);
}

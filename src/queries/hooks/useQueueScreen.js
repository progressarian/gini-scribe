import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api, { API_URL } from "../../services/api";
import { QUEUE_SIGNALS } from "../../../shared/chiefQueue.js";
import { createLiveConnection } from "./giniflowLiveConnection";

const QUEUE_KEY = ["queue-screen"];
const COALESCE_MS = 200;
const DROP_GRACE_MS = 8000;
const POLL_LIVE_MS = 60_000;
const POLL_OFFLINE_MS = 10_000;

const queueQuery = (view, path, live) => ({
  queryKey: [...QUEUE_KEY, view],
  queryFn: async () => (await api.get(path, { silentError: true })).data,
  refetchInterval: live ? POLL_LIVE_MS : POLL_OFFLINE_MS,
  refetchIntervalInBackground: true,
  networkMode: "always",
});

export const useQueueScreen = (live) => useQuery(queueQuery("screen", "/api/queue-screen", live));

export const useQueueManager = (live) =>
  useQuery(queueQuery("manage", "/api/queue-screen/manage", live));

const useQueueMutation = (mutationFn) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (variables) => (await mutationFn(variables)).data,
    onSettled: () => queryClient.invalidateQueries({ queryKey: QUEUE_KEY }),
  });
};

export const useSetQueueStage = () =>
  useQueueMutation(({ visitId, stage }) =>
    api.patch(`/api/queue-screen/visits/${visitId}/stage`, { stage }, { silentError: true }),
  );

export const useSetQueueToken = () =>
  useQueueMutation(({ visitId, token }) =>
    api.patch(`/api/queue-screen/visits/${visitId}/token`, { token }, { silentError: true }),
  );

export const useSetCurrentToken = () =>
  useQueueMutation(({ token }) =>
    api.patch("/api/queue-screen/current-token", { token }, { silentError: true }),
  );

export const useSetQueueMo = () =>
  useQueueMutation(({ visitId, rxMoId }) =>
    api.patch(`/api/giniflow/triage/${visitId}`, { rxMoId }, { silentError: true }),
  );

export const usePlaceInQueue = () =>
  useQueueMutation(({ visitId, beforeVisitId }) =>
    api.patch(
      `/api/queue-screen/visits/${visitId}/place`,
      { beforeVisitId },
      { silentError: true },
    ),
  );

export const useResetQueueOrder = () =>
  useQueueMutation(() => api.delete("/api/queue-screen/order", { silentError: true }));

export function useQueueLive() {
  const queryClient = useQueryClient();
  const [live, setLive] = useState(null);

  useEffect(() => {
    let refreshTimer = null;
    let dropTimer = null;

    const refresh = () => {
      refreshTimer ??= setTimeout(() => {
        refreshTimer = null;
        queryClient.invalidateQueries({ queryKey: QUEUE_KEY });
      }, COALESCE_MS);
    };

    const connection = createLiveConnection({
      url: ({ lastEventId }) => {
        const params = new URLSearchParams({
          token: localStorage.getItem("gini_auth_token") || "",
        });
        if (lastEventId) params.set("lastEventId", lastEventId);
        return `${API_URL}/api/queue-screen/events?${params}`;
      },
      EventSourceImpl: EventSource,
      onSignal: ({ kind }) => QUEUE_SIGNALS.includes(kind) && refresh(),
      onResync: refresh,
      onStatus: (connected) => {
        clearTimeout(dropTimer);
        if (connected) {
          setLive(true);
          refresh();
          return;
        }
        refresh();
        dropTimer = setTimeout(() => setLive(false), DROP_GRACE_MS);
      },
    });
    connection.start();

    const onVisible = () => document.visibilityState === "visible" && connection.reconnectNow();
    document.addEventListener("visibilitychange", onVisible);
    const onOffline = () => {
      clearTimeout(dropTimer);
      setLive(false);
    };
    const onOnline = () => {
      connection.stop();
      connection.start();
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      connection.stop();
      clearTimeout(refreshTimer);
      clearTimeout(dropTimer);
    };
  }, [queryClient]);

  return live;
}

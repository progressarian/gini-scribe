import { useInfiniteQuery } from "@tanstack/react-query";
import api from "../../services/api.js";

const LIST_SIZE = 10;
const THREAD_SIZE = 50;

export const genieChatKeys = {
  all: ["genie-chats"],
  list: (search) => ["genie-chats", "list", search],
  thread: (patientId) => ["genie-chats", "thread", patientId],
};

export function useGenieChatList(search) {
  return useInfiniteQuery({
    queryKey: genieChatKeys.list(search),
    initialPageParam: 1,
    queryFn: async ({ pageParam }) =>
      (
        await api.get("/api/genie-chats", {
          params: { page: pageParam, limit: LIST_SIZE, ...(search ? { search } : {}) },
        })
      ).data,
    getNextPageParam: (last) => (last && last.page < last.totalPages ? last.page + 1 : undefined),
  });
}

export function useGenieThread(patientId) {
  return useInfiniteQuery({
    queryKey: genieChatKeys.thread(patientId),
    initialPageParam: null,
    queryFn: async ({ pageParam }) => {
      const { data } = await api.get(`/api/patients/${patientId}/genie-chat`, {
        params: { limit: THREAD_SIZE, ...(pageParam ? { before: pageParam } : {}) },
      });
      return { messages: Array.isArray(data?.data) ? data.data : [], hasMore: !!data?.hasMore };
    },
    getNextPageParam: (last) =>
      last.hasMore && last.messages.length ? last.messages[0].created_at : undefined,
    refetchOnWindowFocus: false,
  });
}

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import api from "../../services/api.js";

const DECIDED = ["pending", "approved", "rejected"];

const listOf = async (params) => {
  const { data } = await api.get("/api/lab-requests", { params });
  return Array.isArray(data) ? data : [];
};

export const useLabRequests = (status) =>
  useQuery({
    queryKey: ["labRequests", "list", status],
    queryFn: () => listOf({ status, priced: 1 }),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });

export const useLabRequestCounts = () =>
  useQuery({
    queryKey: ["labRequests", "stats"],
    queryFn: async () => {
      const lists = await Promise.all(DECIDED.map((status) => listOf({ status })));
      const counts = Object.fromEntries(DECIDED.map((status, i) => [status, lists[i].length]));
      return { ...counts, all: lists.reduce((sum, list) => sum + list.length, 0) };
    },
    staleTime: 15_000,
  });

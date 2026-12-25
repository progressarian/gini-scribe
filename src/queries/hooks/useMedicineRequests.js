import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import api from "../../services/api.js";

const PAGE_SIZE = 30;
const STALE_MS = 30_000;
export const SIDE_EFFECTS_LIMIT = 500;

const filled = (params) => Object.fromEntries(Object.entries(params).filter(([, value]) => value));

const useRequestPages = (key, url, { status, ...filters }) =>
  useInfiniteQuery({
    queryKey: [key, "list", { status, ...filters }],
    initialPageParam: 1,
    queryFn: async ({ pageParam }) =>
      (
        await api.get(url, {
          params: { ...filled(filters), status, page: pageParam, limit: PAGE_SIZE },
        })
      ).data,
    getNextPageParam: (last) => (last && last.page < last.totalPages ? last.page + 1 : undefined),
    placeholderData: keepPreviousData,
  });

const useRequestCounts = (key, url, filters) =>
  useQuery({
    queryKey: [key, "stats", filters],
    queryFn: async () => {
      const { data } = await api.get(`${url}/stats`, { params: filled(filters) });
      return { ...data, all: data.total };
    },
    placeholderData: keepPreviousData,
    staleTime: STALE_MS,
  });

const useDecision = (key, url) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...body }) => (await api.patch(`${url}/${id}`, body)).data,
    onSettled: () => queryClient.invalidateQueries({ queryKey: [key] }),
  });
};

const REFILLS = ["refills", "/api/refill-requests"];
const DOSES = ["doseChange", "/api/dose-change-requests"];
const EFFECTS = ["side-effects", "/api/side-effects"];

export const useRefillRequests = (filters) => useRequestPages(...REFILLS, filters);
export const useRefillCounts = (filters) => useRequestCounts(...REFILLS, filters);
export const useRefillDecision = () => useDecision(...REFILLS);

export const useDoseRequests = (filters) => useRequestPages(...DOSES, filters);
export const useDoseCounts = (filters) => useRequestCounts(...DOSES, filters);
export const useDoseDecision = () => useDecision(...DOSES);

export const useSideEffects = (filters) => {
  const params = Object.fromEntries(
    Object.entries(filters).filter(([, value]) => value && value !== "all"),
  );
  return useQuery({
    queryKey: ["side-effects", "list", params],
    queryFn: async () => {
      const { data } = await api.get(EFFECTS[1], {
        params: { ...params, limit: SIDE_EFFECTS_LIMIT },
      });
      return data?.data || [];
    },
    placeholderData: keepPreviousData,
    staleTime: STALE_MS,
  });
};
export const useSideEffectDecision = () => useDecision(...EFFECTS);

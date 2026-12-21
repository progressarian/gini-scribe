import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import api from "../../services/api";
import { toast } from "../../stores/uiStore";
import { qk } from "../keys";
import { availabilityQuery, patientKey } from "../../lib/slotAvailability";
import { FOLLOW_UP_LOAD_KEY } from "./useFollowUpLoad";
import { HOME_COLLECTION_LOAD_KEY } from "./useHomeCollectionLoad";

const arr = (v) => (Array.isArray(v) ? v : []);

const idKey = (ids) => [...new Set(ids)].sort((a, b) => a - b).join(",");

export const PAGE_SIZE = 50;

// A patient with no appointment can be called — the server opens a lead row for
// the call fields. Everything else on the row has nothing to write to, and this
// is what the sheet says instead of the server's bare "Not found".
const NO_APPOINTMENT_MSG =
  "Only call details can be recorded until this patient has an appointment — use “Book next” to book one.";

// How many charts on one phone number the booking form will offer to choose
// between. Beyond this the desk should search by name or File No instead.
export const PHONE_MATCH_LIMIT = 10;

export function useGhmDoctors({ enabled = true } = {}) {
  return useQuery({
    enabled,
    queryKey: qk.ghm.doctors(),
    queryFn: async () => {
      const { data } = await api.get("/api/ghm-appointments/doctors");
      return arr(data).map((d) => d.doctor_name);
    },
    staleTime: 10 * 60 * 1000,
  });
}

export function useCcAgents() {
  return useQuery({
    queryKey: qk.ghm.ccAgents(),
    queryFn: async () => {
      const { data } = await api.get("/api/cc-calling/agents");
      return arr(data).map((a) => a.name);
    },
    staleTime: 10 * 60 * 1000,
  });
}

export function useGhmList({ buildQuery, enabled = true, keepPrevious = true }) {
  return useInfiniteQuery({
    queryKey: qk.ghm.list(buildQuery(1, PAGE_SIZE).toString()),
    queryFn: async ({ pageParam }) => {
      const { data } = await api.get(`/api/ghm-appointments?${buildQuery(pageParam, PAGE_SIZE)}`);
      return data || {};
    },
    initialPageParam: 1,
    getNextPageParam: (last, pages) =>
      (last?.page || pages.length) < (last?.totalPages || 1)
        ? (last?.page || pages.length) + 1
        : undefined,
    enabled,
    placeholderData: keepPrevious ? keepPreviousData : undefined,
    staleTime: 15_000,
  });
}

const ROW_REFRESH_VIEWS = new Set(["lookup", "missed", "changes"]);

export async function refreshGhmRows(queryClient, buildQuery, ids) {
  const params = buildQuery(1, PAGE_SIZE);
  if (ROW_REFRESH_VIEWS.has(params.get("mode"))) return false;
  const key = qk.ghm.list(params.toString());
  const cached = queryClient.getQueryData(key);
  if (!cached?.pages?.length) return false;
  params.set("ids", ids.join(","));
  const { data } = await api.get(`/api/ghm-appointments?${params}`);
  const fresh = new Map((data?.data || []).map((row) => [row.id, row]));
  const listed = new Set(cached.pages.flatMap((pg) => (pg?.data || []).map((row) => row.id)));
  if ([...fresh.keys()].some((id) => !listed.has(id))) return false;
  const changed = new Set(ids);
  queryClient.setQueryData(key, (old) =>
    old?.pages
      ? {
          ...old,
          pages: old.pages.map((pg, i) => ({
            ...pg,
            ...(i === 0
              ? { summary: data?.summary ?? pg.summary, total: data?.total ?? pg.total }
              : null),
            data: (pg?.data || []).flatMap((row) =>
              changed.has(row.id) ? (fresh.has(row.id) ? [fresh.get(row.id)] : []) : [row],
            ),
          })),
        }
      : old,
  );
  return true;
}

function useIdBatch(keyFn, url, ids, field, options = {}) {
  const key = idKey(ids);
  return useQuery({
    queryKey: keyFn(key),
    queryFn: async () => {
      const { data } = await api.post(url, { [field]: key.split(",").map(Number) });
      return data || {};
    },
    enabled: key.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    ...options,
  });
}

export function useGhmBiomarkers(patientIds) {
  return useIdBatch(
    qk.ghm.biomarkers,
    "/api/ghm-appointments/biomarkers",
    patientIds,
    "patient_ids",
  );
}

// The export can carry more rows than the table has loaded, so it asks for the
// last visit itself instead of reading the visible page's cache. Sent in chunks
// — one id list per request keeps the query planner off a huge array.
const LAST_VISIT_CHUNK = 200;

export async function fetchLastVisit(patientIds, before = null) {
  const ids = [...new Set((patientIds || []).filter((id) => Number.isInteger(id)))];
  const out = {};
  for (let i = 0; i < ids.length; i += LAST_VISIT_CHUNK) {
    const { data } = await api.post("/api/ghm-appointments/last-visit", {
      patient_ids: ids.slice(i, i + LAST_VISIT_CHUNK),
      ...(before ? { before } : null),
    });
    Object.assign(out, data || {});
  }
  return out;
}

export function useGhmLastVisit(patientIds) {
  return useIdBatch(
    qk.ghm.lastVisit,
    "/api/ghm-appointments/last-visit",
    patientIds,
    "patient_ids",
  );
}

export function useObtTeam() {
  return useQuery({
    queryKey: qk.ghm.obtTeam(),
    queryFn: async () => arr((await api.get("/api/obt-assignments/team")).data),
    staleTime: 10 * 60 * 1000,
  });
}

export function useObtAssignments(patientIds) {
  return useIdBatch(
    qk.ghm.obtAssignments,
    "/api/obt-assignments/lookup",
    patientIds,
    "patient_ids",
  );
}

export async function fetchObtAssignments(patientIds) {
  const ids = [...new Set((patientIds || []).filter((id) => Number.isInteger(id)))];
  const out = {};
  for (let i = 0; i < ids.length; i += LAST_MO_CHUNK) {
    const { data } = await api.post("/api/obt-assignments/lookup", {
      patient_ids: ids.slice(i, i + LAST_MO_CHUNK),
    });
    Object.assign(out, data || {});
  }
  return out;
}

export function useAssignCalls() {
  return useGhmMutation(
    async ({ patientIds, memberId }) =>
      (
        await api.post("/api/obt-assignments/assign", {
          patient_ids: patientIds,
          assigned_to_id: memberId || null,
        })
      ).data,
    [qk.ghm.any.obtAssignments, qk.ghm.any.list, qk.ghm.any.changes],
  );
}

export function useDivideCalls() {
  return useGhmMutation(
    async ({ patientIds, memberIds }) =>
      (
        await api.post("/api/obt-assignments/divide", {
          patient_ids: patientIds,
          member_ids: memberIds,
        })
      ).data,
    [qk.ghm.any.obtAssignments, qk.ghm.any.list, qk.ghm.any.changes],
  );
}

export function useGhmSlotCounts(dates) {
  const key = [...new Set((dates || []).filter(Boolean))].sort().join(",");
  return useQuery({
    queryKey: qk.ghm.slotCounts(key),
    queryFn: async () => {
      const { data } = await api.get(
        `/api/ghm-appointments/slot-counts?dates=${encodeURIComponent(key)}`,
      );
      return data || {};
    },
    enabled: key.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

// Day-scoped discount-category tallies. Not taken from the list summary, which
// counts only the rows the current filters match — this is the whole day's mix.
export function useCategoryCounts(date) {
  return useQuery({
    queryKey: qk.ghm.categoryCounts(date),
    queryFn: async () => {
      const { data } = await api.get(`/api/ghm-appointments/category-counts?date=${date}`);
      return data?.categories || {};
    },
    enabled: !!date,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

export function useCallAttemptCounts(appointmentIds) {
  return useIdBatch(
    qk.ghm.attemptCounts,
    "/api/call-attempts/counts",
    appointmentIds,
    "appointment_ids",
  );
}

// Who is on a call with which patient right now. Polled, not pushed: the flag
// only has to be fresh enough that a second agent sees it before dialling, and
// it expires server-side, so a short interval is enough.
export function useActiveCalls(appointmentIds) {
  return useIdBatch(
    qk.ghm.activeCalls,
    "/api/ghm-appointments/active-calls",
    appointmentIds,
    "appointment_ids",
    { staleTime: 5_000, refetchInterval: 15_000, refetchOnWindowFocus: true },
  );
}

export function useCallClaim() {
  const queryClient = useQueryClient();
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: qk.ghm.any.activeCalls });
    // Releasing the flag writes the session row, so the open History panel is
    // stale the moment the claim clears.
    queryClient.invalidateQueries({ queryKey: qk.ghm.any.callSessions });
    queryClient.invalidateQueries({ queryKey: qk.ghm.any.unloggedCalls });
  };
  const claim = useMutation({
    mutationFn: async (appointmentId) => {
      const { data } = await api.post(`/api/ghm-appointments/${appointmentId}/calling`);
      return data;
    },
    onSettled: invalidate,
  });
  const takeOver = useMutation({
    mutationFn: async (appointmentId) => {
      const { data } = await api.post(`/api/ghm-appointments/${appointmentId}/calling`, {
        release_previous: true,
      });
      return data;
    },
    onSettled: invalidate,
  });
  const release = useMutation({
    mutationFn: async (appointmentId) => {
      const { data } = await api.delete(`/api/ghm-appointments/${appointmentId}/calling`);
      return data;
    },
    onSettled: invalidate,
  });
  return { claim, release, takeOver };
}

export function useUnloggedCalls(enabled = true) {
  return useQuery({
    queryKey: qk.ghm.unloggedCalls(),
    queryFn: async () => arr((await api.get("/api/call-sessions/unlogged")).data),
    enabled,
    staleTime: 10_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

export function useCallAttempts(appointmentId) {
  return useQuery({
    queryKey: qk.ghm.callAttempts(appointmentId),
    queryFn: async () => {
      const { data } = await api.get(`/api/call-attempts?appointment_id=${appointmentId}`);
      return arr(data);
    },
  });
}

export function useCallSessions(appointmentId) {
  return useQuery({
    queryKey: qk.ghm.callSessions(appointmentId),
    queryFn: async () => {
      const { data } = await api.get(`/api/call-sessions?appointment_id=${appointmentId}`);
      return arr(data);
    },
  });
}

export function useAppointmentChanges(appointmentId) {
  return useQuery({
    queryKey: qk.ghm.changes(appointmentId),
    queryFn: async () => {
      const { data } = await api.get(`/api/appointment-changes?appointment_id=${appointmentId}`);
      return arr(data);
    },
  });
}

export function useGhmDisplaySettings() {
  return useQuery({
    queryKey: ["ghm", "display-settings"],
    queryFn: async () => (await api.get("/api/ghm-appointments/display-settings")).data,
    staleTime: 60_000,
  });
}

export function useScheduleSlotsFor(pairs, enabled) {
  const key = [...new Set(pairs)].sort().join(",");
  return useQuery({
    queryKey: [...qk.ghm.any.availability, "days", key],
    queryFn: async () =>
      (await api.get(`/api/availability/days?pairs=${encodeURIComponent(key)}`)).data,
    enabled: enabled && key.length > 0,
    staleTime: 60_000,
  });
}

const dayAvailability = (doctor, date, patient) => ({
  queryKey: [...qk.ghm.availability(doctor, date), patientKey(patient)],
  queryFn: async () => {
    const { data } = await api.get(availabilityQuery(doctor, date, patient));
    return data?.resolved ? data.slots || [] : null;
  },
});

export function useDayAvailability(doctor, date, patient) {
  return useQuery({
    ...dayAvailability(doctor, date, patient),
    enabled: !!doctor && !!date,
    staleTime: 60_000,
  });
}

export function usePatientByFileNo(fileNo) {
  const trimmed = String(fileNo || "").trim();
  return useQuery({
    queryKey: qk.ghm.patientByFileNo(trimmed),
    queryFn: async () => {
      const { data } = await api.get(`/api/patients?q=${encodeURIComponent(trimmed)}&limit=1`);
      const hit = arr(data?.data)[0];
      return hit && String(hit.file_no || "").toLowerCase() === trimmed.toLowerCase() ? hit : null;
    },
    enabled: trimmed.length >= 3,
    staleTime: 60_000,
  });
}

// A phone number is NOT unique — families share one, and ~24% of patients with
// a number share it with someone. So this returns EVERY chart on the number and
// lets the caller decide; picking the first would book the wrong family member.
export function usePatientsByPhone(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  return useQuery({
    queryKey: qk.ghm.patientByPhone(digits),
    queryFn: async () => {
      const { data } = await api.get(
        `/api/patients?q=${encodeURIComponent(digits)}&limit=${PHONE_MATCH_LIMIT}`,
      );
      return arr(data?.data).filter((hit) =>
        [hit?.phone, ...(Array.isArray(hit?.alt_phone) ? hit.alt_phone : [])].some(
          (v) =>
            String(v || "")
              .replace(/\D/g, "")
              .endsWith(digits) && String(v || "").replace(/\D/g, "").length >= 10,
        ),
      );
    },
    enabled: digits.length === 10,
    staleTime: 60_000,
  });
}

export function useDoctorConflicts(enabled = true) {
  return useQuery({
    queryKey: qk.ghm.conflicts("upcoming"),
    queryFn: async () => {
      const { data } = await api.get(`/api/appointments/conflicts`);
      return arr(data?.conflicts);
    },
    enabled,
  });
}

// `keys` is the set of query prefixes this write actually changes — nothing
// else is touched, and only mounted queries refetch. The doctor and CC-agent
// lists are deliberately never in it: no appointment edit changes them.
function useGhmMutation(mutationFn, keys, options = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    ...options,
    onSettled: (...args) => {
      for (const queryKey of keys)
        queryClient.invalidateQueries({ queryKey, refetchType: "active" });
      options.onSettled?.(...args);
    },
  });
}

const SLOT_COUNT_FIELDS = [
  "preferred_time_slot",
  "preferred_date",
  "preferred_doctor",
  "doctor_name",
  "time_slot",
  "appointment_date",
  "status",
];

const BOOKED_CALL_FIELDS = [
  ["call_status", "call_status"],
  ["call_status_any", "call_status"],
  ["call_date", "call_date"],
  ["call_made_by", "call_made_by"],
];

const BOOKING_FIELDS = ["booking_status", "time_slot", "preferred_time_slot"];

const istToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export function usePatchAppointment(listKey, applyOptimistic) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, field, value, extra }) => {
      const { data } = await api.patch(`/api/ghm-appointments/${id}`, {
        [field]: value,
        ...extra,
      });
      return data;
    },
    onMutate: async ({ id, field, value }) => {
      await queryClient.cancelQueries({ queryKey: listKey });
      const previous = queryClient.getQueryData(listKey);
      queryClient.setQueryData(listKey, (old) => applyOptimistic(old, id, field, value));
      return { previous };
    },
    onSuccess: (data, { id, field }) => {
      if (!BOOKING_FIELDS.includes(field) || data?.booking_status !== "booked") return;
      if (!data.call_status || String(data.call_date || "").slice(0, 10) !== istToday()) return;
      queryClient.setQueryData(listKey, (old) =>
        BOOKED_CALL_FIELDS.reduce(
          (acc, [to, from]) => applyOptimistic(acc, id, to, data[from]),
          old,
        ),
      );
    },
    onError: (e, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(listKey, ctx.previous);
      // A rejected edit must say why — the optimistic cell has just snapped
      // back on its own otherwise.
      toast(
        e?.response?.status === 404
          ? NO_APPOINTMENT_MSG
          : e?.response?.data?.error || "Could not save that change.",
        "error",
      );
    },
    onSettled: (_data, _error, { field }) => {
      // The optimistic cell is already correct, so the list is only marked
      // stale — it refetches on the next focus, not under the edit.
      queryClient.invalidateQueries({ queryKey: qk.ghm.any.list, refetchType: "none" });
      if (field === "call_status" || BOOKING_FIELDS.includes(field)) {
        queryClient.invalidateQueries({ queryKey: qk.ghm.any.activeCalls });
        queryClient.invalidateQueries({ queryKey: qk.ghm.any.callSessions });
        queryClient.invalidateQueries({ queryKey: qk.ghm.any.unloggedCalls });
      }
      queryClient.invalidateQueries({
        queryKey: qk.ghm.any.categoryCounts,
        refetchType: "active",
      });
      if (SLOT_COUNT_FIELDS.includes(field))
        queryClient.invalidateQueries({ queryKey: qk.ghm.any.slotCounts });
      if (field === "preferred_date")
        queryClient.invalidateQueries({ queryKey: FOLLOW_UP_LOAD_KEY });
    },
  });
}

// Patient details corrected after the booking — several fields land together,
// and the server writes them to the appointment and the patient master both.
export function useUpdateAppointmentPatient() {
  return useGhmMutation(
    async ({ id, ...fields }) => {
      const { data } = await api.patch(`/api/ghm-appointments/${id}`, fields);
      return data;
    },
    [qk.ghm.any.list, qk.ghm.any.categoryCounts, qk.ghm.any.slotCounts, qk.ghm.any.changes],
  );
}

export function useCreateAppointment() {
  return useGhmMutation(
    async (form) => {
      const { data } = await api.post("/api/ghm-appointments", form);
      return data;
    },
    [
      qk.ghm.any.list,
      qk.ghm.any.slotCounts,
      qk.ghm.any.categoryCounts,
      qk.ghm.any.availability,
      qk.ghm.any.conflicts,
    ],
  );
}

// The attempt is mirrored onto the appointment's call columns and clears the
// "calling now" claim, so the day list and the claim flag move with it.
export function useLogCallAttempt() {
  return useGhmMutation(
    async (body) => {
      const { data } = await api.post("/api/call-attempts", body);
      return data;
    },
    [
      qk.ghm.any.attemptCounts,
      qk.ghm.any.callAttempts,
      qk.ghm.any.activeCalls,
      qk.ghm.any.list,
      qk.ghm.any.unloggedCalls,
    ],
  );
}

export function useDeleteCallAttempt() {
  return useGhmMutation(
    async (id) => {
      const { data } = await api.delete(`/api/call-attempts/${id}`);
      return data;
    },
    [qk.ghm.any.attemptCounts, qk.ghm.any.callAttempts, qk.ghm.any.list],
  );
}

export function useDeleteAppointmentChange() {
  return useGhmMutation(
    async (id) => {
      const { data } = await api.delete(`/api/appointment-changes/${id}`);
      return data;
    },
    [qk.ghm.any.changes],
  );
}

export function useReassignAppointment() {
  return useGhmMutation(
    async ({ appointmentId, body }) => {
      const { data } = await api.put(`/api/appointments/${appointmentId}/reassign`, body);
      return data;
    },
    [qk.ghm.any.list, qk.ghm.any.conflicts, qk.ghm.any.changes],
  );
}

// One request for the whole list: `export=1` tells the API to ignore paging and
// return every row the current filters match. Walking pages could also miss or
// repeat rows when the data shifted mid-export.
export function useExportPages(buildQuery, exportPageSize) {
  return useMutation({
    mutationFn: async () => {
      const params = buildQuery(1, exportPageSize);
      params.set("export", "1");
      const { data } = await api.get(`/api/ghm-appointments?${params}`);
      if (data?.truncated) {
        toast(
          `This view has ${data.total} rows and the export is capped at ${data.exported}. ` +
            `Narrow it with a filter to get the rest.`,
          "warn",
        );
      }
      return arr(data?.data);
    },
  });
}

export function useGhmStatusChanges(params) {
  return useQuery({
    queryKey: qk.ghm.statusChanges(params),
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data } = await api.get("/api/ghm-appointments", {
        params: { mode: "changes", ...params },
      });
      return data;
    },
  });
}

export function useExportStatusChanges() {
  return useMutation({
    mutationFn: async (params) => {
      const { data } = await api.get("/api/ghm-appointments", {
        params: { mode: "changes", ...params, export: 1 },
      });
      if ((data?.total || 0) > arr(data?.data).length) {
        toast(
          `This range has ${data.total} changes and the export is capped at ${arr(data?.data).length}. ` +
            `Pick a shorter range to get the rest.`,
          "warn",
        );
      }
      return data;
    },
  });
}

const patchListRow = (queryClient, listKey, id, fields) =>
  queryClient.setQueryData(listKey, (old) =>
    old?.pages
      ? {
          ...old,
          pages: old.pages.map((pg) => ({
            ...pg,
            data: arr(pg?.data).map((r) => (r.id === id ? { ...r, ...fields } : r)),
          })),
        }
      : old,
  );

export function useSaveOnlineConsult(listKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, date, note }) =>
      (await api.patch(`/api/ghm-appointments/${id}/online-consult`, { date, note })).data,
    onSuccess: (data, { id }) => {
      patchListRow(queryClient, listKey, id, { online_consult: data.online_consult });
      queryClient.invalidateQueries({ queryKey: qk.ghm.any.list, refetchType: "none" });
      queryClient.invalidateQueries({ queryKey: FOLLOW_UP_LOAD_KEY });
      toast("Online consultation date saved.", "success");
    },
    onError: (e) =>
      toast(e?.response?.data?.error || "Could not save the online consultation date.", "error"),
  });
}

export function useSaveHomeCollectionDate(listKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, date }) =>
      (await api.put(`/api/ghm-appointments/${id}/home-collection-date`, { date })).data,
    onSuccess: ({ id, ...fields }) => {
      patchListRow(queryClient, listKey, id, fields);
      queryClient.invalidateQueries({ queryKey: qk.ghm.any.list, refetchType: "none" });
      queryClient.invalidateQueries({ queryKey: HOME_COLLECTION_LOAD_KEY });
      toast(
        fields.home_collection_date
          ? "Home collection date saved."
          : "Home collection date cleared.",
        "success",
      );
    },
    onError: (e) => {
      queryClient.invalidateQueries({ queryKey: HOME_COLLECTION_LOAD_KEY });
      toast(e?.response?.data?.error || "Could not save the home collection date.", "error");
    },
  });
}

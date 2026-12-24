import { create } from "zustand";
import api from "../services/api.js";
import usePatientStore from "./patientStore.js";
import useVitalsStore from "./vitalsStore.js";
import useClinicalStore from "./clinicalStore.js";
import usePlanStore, { resolveLabPlan } from "./planStore.js";
import useAuthStore from "./authStore.js";
import useLabStore from "./labStore.js";
import useExamStore from "./examStore.js";
import {
  DEFAULT_PATIENT_PAGE_SIZE,
  EMPTY_PATIENT_FILTERS,
  NEWEST_PATIENT_SORT,
} from "../../shared/patientListFilters.js";
import { LAB_PLAN_MESSAGES, labPlanProblem } from "../../shared/followUp.js";

const fetchPatientPage = async (state, page) => {
  const { searchQuery, searchFilters, searchSort, searchPageSize } = state;
  const params = new URLSearchParams({
    limit: String(searchPageSize),
    page: String(page),
    sort: searchSort,
  });
  const given = {
    q: (searchQuery || "").trim(),
    ...searchFilters,
  };
  for (const [key, value] of Object.entries(given)) if (value) params.set(key, value);
  return (await api.get(`/api/patients?${params}`)).data;
};

const patientPage = (res) => ({
  dbPatients: res?.data || [],
  searchPage: res?.page || 1,
  searchTotal: res?.total || 0,
});

const isTooShort = (q) => (q || "").trim().length === 1;

let searchTimer = null;
let searchReqId = 0;
let _toastFn = null;

// Global toast — callable from stores, components, anywhere
const ERROR_REPEAT_WINDOW_MS = 15000;
const recentErrors = new Map();

export const toast = (message, type = "success", duration = 4000, action = null) => {
  if (type === "error" && typeof message === "string") {
    const now = Date.now();
    if (now - (recentErrors.get(message) || 0) < ERROR_REPEAT_WINDOW_MS) return;
    recentErrors.set(message, now);
  }
  if (_toastFn) _toastFn(message, type, duration, action);
};

// Called once from App to wire up the React toast context
export const setToastFn = (fn) => {
  _toastFn = fn;
};

const useUiStore = create((set, get) => ({
  // ── state ──
  loading: {},
  errors: {},
  saveStatus: "",
  draftSaved: "",
  showSearch: false,
  searchQuery: "",
  searchFilters: EMPTY_PATIENT_FILTERS,
  searchSort: NEWEST_PATIENT_SORT,
  searchFailed: false,
  dbPatients: [],
  searchLoading: false,
  searchPage: 1,
  searchPageSize: DEFAULT_PATIENT_PAGE_SIZE,
  searchTotal: 0,

  // ── simple setters ──
  setLoading: (valOrFn) => {
    if (typeof valOrFn === "function") {
      set((state) => ({ loading: valOrFn(state.loading) }));
    } else {
      set({ loading: valOrFn });
    }
  },
  setErrors: (valOrFn) => {
    if (typeof valOrFn === "function") {
      set((state) => ({ errors: valOrFn(state.errors) }));
    } else {
      set({ errors: valOrFn });
    }
  },
  setSaveStatus: (val) => set({ saveStatus: val }),
  setDraftSaved: (val) => set({ draftSaved: val }),
  setShowSearch: (val) => set({ showSearch: val }),
  setSearchPageSize: (val) => set({ searchPageSize: val }),
  setSearchQuery: (val) => set({ searchQuery: val }),
  applySearch: (patch) => {
    clearTimeout(searchTimer);
    set(patch);
    return get().searchPatientsDB();
  },
  setDbPatients: (val) => set({ dbPatients: val }),

  // ── clearErr ──
  clearErr: (id) => set((state) => ({ errors: { ...state.errors, [id]: null } })),

  searchPatientsDB: (toast) => get().loadPatientPage(1, toast),

  loadPatientPage: async (page, toast) => {
    const myId = ++searchReqId;
    if (isTooShort(get().searchQuery)) {
      set({ ...patientPage(null), searchLoading: false, searchFailed: false });
      return;
    }
    set({ searchLoading: true, searchFailed: false, searchPage: page });
    try {
      const res = await fetchPatientPage(get(), page);
      if (myId !== searchReqId) return;
      if (page > 1 && page > res.totalPages) {
        await get().loadPatientPage(Math.max(1, res.totalPages), toast);
        return;
      }
      set(patientPage(res));
    } catch (err) {
      if (myId !== searchReqId) return;
      if (toast) toast("Patient search failed", "warn");
      set({ dbPatients: [], searchTotal: 0, searchFailed: true });
    }
    if (myId === searchReqId) set({ searchLoading: false });
  },

  // ── debounced search (for typing) ──
  debouncedSearch: (q) => {
    clearTimeout(searchTimer);
    searchReqId++;
    set({ searchQuery: q });
    searchTimer = setTimeout(() => get().searchPatientsDB(), 350);
  },

  // ── clearSearch ──
  clearSearch: () =>
    set({
      searchQuery: "",
      dbPatients: [],
      searchPage: 1,
      searchTotal: 0,
    }),

  // ── initFind: called when FindPage mounts ──
  initFind: () => get().searchPatientsDB(),

  // ── saveConsultation: persist patient + vitals + clinical data ──
  saveConsultation: async () => {
    const { patient, dbPatientId, savePatient, setPatientFullData } = usePatientStore.getState();
    if (!patient.name?.trim()) return;

    const planState = usePlanStore.getState();
    const conDataNow = useClinicalStore.getState().conData;
    const labPlan = resolveLabPlan(planState, conDataNow);
    const followUpDate = planState.nextVisitDate || conDataNow?.follow_up?.date || null;
    const labProblem = followUpDate
      ? labPlanProblem({ ...labPlan, fromDate: new Date().toISOString().split("T")[0] })
      : null;
    if (labProblem) {
      set({ saveStatus: `⚠ ${LAB_PLAN_MESSAGES[labProblem]} in Follow Up before saving` });
      setTimeout(() => set({ saveStatus: "" }), 5000);
      return;
    }

    set({ saveStatus: "Saving..." });

    try {
      // 1. Ensure patient is saved in DB
      let patientId = dbPatientId;
      if (!patientId) {
        const result = await savePatient();
        if (result.error) {
          set({ saveStatus: "Save failed" });
          setTimeout(() => set({ saveStatus: "" }), 3000);
          return;
        }
        patientId = result.data?.id;
      }

      // 2. Gather clinical data from stores
      const vitals = useVitalsStore.getState().vitals;
      const { moData, conData, moTranscript, conTranscript, quickTranscript } =
        useClinicalStore.getState();
      const { examData, examNotes, getExamSummary } = useExamStore.getState();
      const { planEdits, nextVisitDate } = usePlanStore.getState();
      const currentDoctor = useAuthStore.getState().currentDoctor;
      const labFollowUp =
        labPlan.labAtGini === null
          ? {}
          : {
              lab_at_gini: labPlan.labAtGini,
              tests_due_date: labPlan.labAtGini
                ? labPlan.labTestDate
                : conData?.follow_up?.tests_due_date || null,
            };

      // 3. Save consultation to backend
      const payload = {
        patient: {
          name: patient.name,
          phone: patient.phone || null,
          age: patient.age || null,
          sex: patient.sex || null,
          fileNo: patient.fileNo || null,
          abhaId: patient.abhaId || null,
          healthId: patient.healthId || null,
          aadhaar: patient.aadhaar || null,
          govtId: patient.govtId || null,
          govtIdType: patient.govtIdType || null,
          dob: patient.dob || null,
          address: patient.address || null,
        },
        vitals: vitals || {},
        moData: moData || null,
        conData: conData
          ? {
              ...conData,
              follow_up: {
                ...(conData.follow_up || {}),
                date: nextVisitDate || conData?.follow_up?.date || null,
                ...labFollowUp,
              },
            }
          : nextVisitDate
            ? { follow_up: { date: nextVisitDate, ...labFollowUp } }
            : null,
        examData: Object.keys(examData || {}).length ? examData : null,
        examNotes: examNotes || null,
        examSummary: getExamSummary() || null,
        moTranscript: moTranscript || null,
        conTranscript: conTranscript || null,
        quickTranscript: quickTranscript || null,
        moName: currentDoctor?.name || null,
        conName: currentDoctor?.name || null,
        planEdits: planEdits || {},
        moDoctorId: currentDoctor?.doctor_id || null,
        conDoctorId: currentDoctor?.doctor_id || null,
        visitDate: new Date().toISOString().split("T")[0],
      };

      await api.post("/api/consultations", payload);

      // 4. Save any unsaved intake reports
      try {
        await useLabStore.getState().saveAllIntakeReports(patientId);
      } catch {
        /* non-critical */
      }

      // 5. Refresh patient full data
      try {
        const { data: full } = await api.get(`/api/patients/${patientId}`);
        setPatientFullData(full);
      } catch {
        /* non-critical */
      }

      set({ saveStatus: "Saved", draftSaved: "" });
      setTimeout(() => set({ saveStatus: "" }), 3000);
    } catch (e) {
      console.error("Save consultation failed:", e);
      set({ saveStatus: "Save failed" });
      setTimeout(() => set({ saveStatus: "" }), 3000);
    }
  },
}));

export default useUiStore;

import { errorText } from "../../lib/errorText";
import {
  ArrowLeft,
  Ban,
  Bandage,
  CalendarClock,
  ChartLine,
  CircleCheck,
  ClipboardList,
  ClipboardPenLine,
  Clock,
  Eye,
  FileBadge,
  FileCheck2,
  Files,
  FileText,
  History,
  LayoutList,
  LogOut,
  MessageCircleQuestionMark,
  MessageSquareText,
  Microscope,
  NotebookPen,
  NotebookText,
  Pill,
  Printer,
  Save,
  Stethoscope,
  TrendingUp,
  TriangleAlert,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useIsMutating, useMutationState, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  useConsult,
  useReleaseConsult,
  useSaveCarePlan,
  useDecideProposal,
  useDecideSuggestion,
} from "../../queries/hooks/useGiniflowDoctor";
import OverviewSection from "./consult/OverviewSection";
import ComplaintsSection from "./consult/ComplaintsSection";
import AdviceSection from "./consult/AdviceSection";
import RxTextSection from "./consult/RxTextSection";
import LabsSection from "./consult/LabsSection";
import PastPrescriptionsSection from "./consult/PastPrescriptionsSection";
import VisitNotesSection from "../../components/visitNotes/VisitNotesSection";
import CarePlanSection from "./consult/CarePlanSection";
import {
  usePrescription,
  useSeedDraft,
  visitWriteKey,
} from "../../queries/hooks/useGiniflowPrescription";
import { isBeforeConsult, vitalsOpenNote } from "../../lib/patientAway";
import PatientAwayNote from "../../components/giniflow/PatientAwayNote";
import MedicinesLoading from "../../components/giniflow/MedicinesLoading";
import FastPathBar from "./consult/FastPathBar";
import ProposalsStrip from "./consult/ProposalsStrip";
import PlanSuggestions from "./consult/PlanSuggestions";
import RxSection from "./consult/RxSection";
import TestsSection from "./consult/TestsSection";
import TestsDueRibbon from "../../components/giniflow/TestsDueRibbon";
import ProceduresSection from "./consult/ProceduresSection";
import MedCardSection from "./consult/MedCardSection";
import CertificateSection from "./consult/CertificateSection";
import FinalizeBar from "./consult/FinalizeBar";
import ConsultEditBar from "./consult/ConsultEditBar";
import FinalizedBar from "./consult/FinalizedBar";
import TrendModal from "./consult/TrendModal";
import VisitSummarySection from "./consult/VisitSummarySection";
import RxParameterSection from "./consult/RxParameterSection";
import VisitNewPatientWorkup from "../../components/visit/VisitNewPatientWorkup";
import PatientHistorySection from "../../components/patientHistory/PatientHistorySection";
import useAuthStore from "../../stores/authStore";
import { useDiagnosisTextEditor } from "../../queries/hooks/useDiagnosisTextEditor";
import { CAPABILITIES, hasCapability } from "../../../shared/permissions.js";
import Ico from "../../components/giniflow/Ico";
import StationBar from "../../components/giniflow/StationBar";
import LoadingRows from "../../components/giniflow/LoadingRows";
import { LabEmpty } from "../../components/giniflow/lab/LabSection";
import { ageSex, avatarColour, initials } from "../../components/giniflow/lab/labDisplay";
import { CATEGORY_BADGE } from "../../components/giniflow/doctor/doctorDisplay";
import "../../styles/giniflow-station.css";
import "../../components/giniflow/lab/labRoom.css";
import "./consult/finalizedBar.css";
import StabilityChip from "../../components/giniflow/StabilityChip";
import RecentConsultChip from "../../components/giniflow/RecentConsultChip";
import {
  clearDraftFields,
  CONSULT_AUTOSAVE_MS,
  readDraft,
  writeDraftNav,
} from "../../lib/consultDraft";
import { fetchPrintableRx, printRxHref } from "../../queries/hooks/useGiniflowRx";
import PdfViewerModal from "../../components/visit/PdfViewerModal";
import PrintRxButton from "../../components/giniflow/PrintRxButton";
import "./DoctorConsultPage.css";
import { doctorLabel } from "../../../shared/labOnly.js";

// The consult screen — gini-doctor-final.html.
//
// One page with a section nav, not a wizard: a consultant re-reads the labs
// while editing the plan, and a wizard turns that into navigation. Deliberately
// unlike Scribe's /intake → … → /plan route sequence (plan §5.2).
//
// Sections live in ./consult/ — one file each, so this file stays the shell.

const NAV = [
  { id: "s-proposals", label: "Chief Endo proposed", icon: Stethoscope },
  { id: "s-overview", label: "Overview", icon: LayoutList },
  { id: "s-patient-history", label: "Patient history", icon: History },
  { id: "s-complaints", label: "Symptoms / History", icon: MessageCircleQuestionMark },
  { id: "s-labs", label: "Labs & graphs", icon: ChartLine },
  { id: "s-past-rx", label: "Previous Rx", icon: Files },
  { id: "s-visit-notes", label: "Visit notes", icon: NotebookPen },
  { id: "s-rx", label: "Prescription", icon: Pill },
  { id: "s-tests", label: "Tests", icon: Microscope },
  { id: "s-procedures", label: "Procedures", icon: Bandage },
  { id: "s-medcard", label: "Medicine card", icon: NotebookText },
  { id: "s-advice", label: "Advice", icon: MessageSquareText },
  { id: "s-plan", label: "Care plan", icon: ClipboardList },
  { id: "s-rx-followUp", label: "Follow-up note", icon: ClipboardPenLine },
  { id: "s-certificate", label: "Medical certificate", icon: FileBadge },
];

// What a section can still be holding that no request has taken yet. The draft
// itself is safe — every Rx edit and the care plan are already written — so the
// guard is only about these three, and it names them rather than asking "are you
// sure?" about nothing in particular.
const DRAFT_LABEL = {
  history: "History note",
  advice: "Advice",
  carePlan: "Care plan",
  tests: "Tests selected but not ordered",
};

const UNSAVED_LABEL = {
  rx: "a medicine change is not saved",
  params: "the vitals and biomarkers table is not saved",
  add: "a medicine has been filled in but not added",
  tests: "tests are selected but not ordered",
  history: "the history note is still saving",
  advice: "the advice is still saving",
  notesText: "the prescription notes are still saving",
  followUpText: "the follow-up note is still saving",
  referralText: "the referral is still saving",
  certificate: "a medical certificate is typed but not printed",
  diagnoses: "the diagnoses are not saved",
};

const FAST_PATH_STATUSES = new Set(["ready_for_doctor", "with_doctor"]);

const NEEDS_DOCTOR = new Set(["add", "tests", "certificate"]);

const reasonOf = (e) =>
  e?.response?.data?.error || (e?.response ? null : e?.message) || "Could not save. Try again.";

const clock = (iso) =>
  iso
    ? new Date(iso).toLocaleTimeString("en-IN", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Asia/Kolkata",
      })
    : "—";

function HeadTile({ icon, label, value, note }) {
  return (
    <div className="cht">
      <span className="cht__icon">
        <Ico as={icon} size={15} />
      </span>
      <div className="cht__text">
        <span>{label}</span>
        <strong>{value}</strong>
        {note && <p className="cht-missing">{note}</p>}
      </div>
    </div>
  );
}

function MarkerGroup({ icon, tone, label, group }) {
  return (
    <span className={`chs ${tone}${group.count ? "" : " is-zero"}`}>
      <Ico as={icon} size={13} />
      <strong>
        {group.count} {label}
      </strong>
      {group.count > 0 && <span>{group.markers.join(" · ")}</span>}
    </span>
  );
}

const reportsText = (consult) => {
  if (consult.testsPending > 0) return "Tests pending";
  const missing = consult.missingResults?.length;
  if (consult.resultsStatus !== "ready") return consult.resultsStatus;
  return missing ? `${missing} value${missing === 1 ? "" : "s"} missing` : "Ready";
};

export default function DoctorConsultPage({ visitId, leaveRef }) {
  const navigate = useNavigate();
  const { data: draft } = usePrescription(visitId);
  const { data: consult, isLoading, isError, error, refetch } = useConsult(visitId);
  const releaseConsult = useReleaseConsult();
  const saveCarePlan = useSaveCarePlan(visitId);
  const decideProposal = useDecideProposal(visitId);
  const decideSuggestion = useDecideSuggestion(visitId);
  const queryClient = useQueryClient();
  const [planVersion, setPlanVersion] = useState(0);
  const [trendMarker, setTrendMarker] = useState(null);
  const [toast, setToast] = useState("");
  const [unsaved, setUnsaved] = useState({});
  const [confirmLeave, setConfirmLeave] = useState(null);
  const [lastSavedAt, setLastSavedAt] = useState(null);
  const toastTimer = useRef(null);
  const flushCarePlan = useRef(null);
  const [nextVisitDate, setNextVisitDate] = useState(null);
  const scrollRef = useRef(null);
  const navRef = useRef(null);
  const tabsRef = useRef(null);
  const [activeNav, setActiveNav] = useState(NAV[0].id);
  const me = useAuthStore((st) => st.currentDoctor);
  const readsHistory = hasCapability(me, CAPABILITIES.PATIENT_CHART);
  const hasProposals =
    !!consult?.proposals?.length || !!draft?.items?.some((i) => i.approval_status === "pending");
  const navItems = NAV.filter(
    (n) =>
      (n.id !== "s-patient-history" || readsHistory) && (n.id !== "s-proposals" || hasProposals),
  );
  const [restored, setRestored] = useState(null);
  const [restorePrompt, setRestorePrompt] = useState(null);
  const [printState, setPrintState] = useState(null);
  const flushHistory = useRef(null);
  const flushAdvice = useRef(null);
  const flushRxNotes = useRef(null);
  const flushFollowUp = useRef(null);
  const flushReferral = useRef(null);
  const requestFinalize = useRef(null);
  const [saveRequested, setSaveRequested] = useState(false);
  const [pendingParams, setPendingParams] = useState(null);
  const [holding, setHolding] = useState(false);
  const flushRxRow = useRef(null);
  const heldSave = useRef(null);
  const saveFailure = useRef(null);
  const writing = useIsMutating({ mutationKey: visitWriteKey(visitId) });

  const markUnsaved = useCallback(
    (key, on) => setUnsaved((u) => (!!u[key] === !!on ? u : { ...u, [key]: !!on })),
    [],
  );
  const dx = useDiagnosisTextEditor(consult?.patientId);
  const held = useRef(null);
  held.current = { dx, params: pendingParams };
  useEffect(() => {
    markUnsaved("diagnoses", dx.dirty);
  }, [dx.dirty, markUnsaved]);
  useEffect(() => {
    markUnsaved("params", !!pendingParams);
  }, [pendingParams, markUnsaved]);
  const pendingWork = useMemo(
    () => Object.keys(unsaved).filter((k) => unsaved[k] && UNSAVED_LABEL[k]),
    [unsaved],
  );

  // When this visit's draft was last written to, by any section. The care plan
  // and every prescription edit share one mutation key for exactly this.
  const writeTimes = useMutationState({
    filters: { mutationKey: visitWriteKey(visitId), status: "success" },
    select: (m) => m.state.submittedAt,
  });
  const newestWrite = writeTimes.length ? Math.max(...writeTimes) : null;
  useEffect(() => {
    if (newestWrite) setLastSavedAt(newestWrite);
  }, [newestWrite]);

  // Closing the tab is the one exit the app cannot finish work for, so it is
  // the one exit that asks the browser to warn.
  useEffect(() => {
    if (!pendingWork.length) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pendingWork.length]);

  const leave = (action) => (pendingWork.length ? setConfirmLeave(() => action) : action());

  useEffect(() => {
    leaveRef.current = leave;
    return () => {
      leaveRef.current = null;
    };
  });

  const showToast = (msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 3500);
  };

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const onSavePlan = useCallback(
    (plan, done) =>
      saveCarePlan.mutate(plan, {
        onSuccess: () => done?.(),
        onError: (e) => showToast(e?.response?.data?.error || "Care plan not saved — try again"),
      }),
    [saveCarePlan],
  );

  const onDecide = (decision) =>
    decideProposal.mutate(decision, {
      onError: (e) => showToast(e?.response?.data?.error || "Decision not saved"),
    });

  const onDecideSuggestion = async (decision) => {
    flushAdvice.current?.();
    flushCarePlan.current?.();
    for (let waited = 0; waited < 5000 && queryClient.isMutating() > 0; waited += 100) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    try {
      await decideSuggestion.mutateAsync(decision);
      setPlanVersion((v) => v + 1);
      return true;
    } catch (e) {
      showToast(e?.response?.data?.error || "Decision not saved");
      return false;
    }
  };

  const openPrint = async () => {
    setPrintState({ phase: "preparing" });
    try {
      await fetchPrintableRx(visitId, "sd");
      setPrintState({ phase: "ready", url: printRxHref(visitId, "sd") });
    } catch (e) {
      setPrintState(null);
      showToast(e.message || "The prescription could not be opened");
    }
  };

  const runHeldSave = async ({ auto }) => {
    const { dx: editor, params } = held.current;
    const jobs = [
      !(auto && editor.stale) && editor.dirty && editor.save(),
      params?.run(),
      !auto && flushRxRow.current?.(),
    ].filter(Boolean);
    if (!jobs.length) return;
    setHolding(true);
    try {
      const failed = (await Promise.allSettled(jobs)).find((r) => r.status === "rejected");
      if (failed) throw new Error(reasonOf(failed.reason));
      setLastSavedAt(Date.now());
    } finally {
      setHolding(false);
    }
  };

  const saveHeld = async ({ auto = false } = {}) => {
    while (heldSave.current) {
      await heldSave.current.catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const run = runHeldSave({ auto });
    heldSave.current = run;
    try {
      await run;
    } finally {
      heldSave.current = null;
    }
  };

  const showFinalized = () => scrollRef.current?.scrollTo({ top: 0 });

  const saveAll = () => {
    saveFailure.current = null;
    setHolding(true);
    saveHeld()
      .catch((e) => {
        saveFailure.current = e.message;
      })
      .finally(() => setHolding(false));
    flushCarePlan.current?.();
    flushHistory.current?.();
    flushAdvice.current?.();
    flushRxNotes.current?.();
    flushFollowUp.current?.();
    flushReferral.current?.();
    setSaveRequested(true);
  };

  const saveAndPrint = () => {
    saveAll();
    if (consult?.editingMine)
      showToast("Save the changes first — the new prescription prints after that");
    else if (consult?.finalized) openPrint();
    else requestFinalize.current?.();
  };

  useEffect(() => {
    if (!saveRequested || writing > 0 || holding) return;
    setSaveRequested(false);
    if (saveFailure.current) {
      showToast(`Not everything was saved: ${saveFailure.current}`);
      return;
    }
    const left = pendingWork.filter((k) => NEEDS_DOCTOR.has(k));
    showToast(
      left.length
        ? `Saved · still open: ${left.map((k) => UNSAVED_LABEL[k]).join(" · ")}`
        : "All changes saved",
    );
  }, [saveRequested, writing, pendingWork, holding]);

  const closePrint = () => setPrintState(null);

  const jumpLock = useRef(0);
  const scrollToSection = (id, smooth) => {
    const scroller = scrollRef.current;
    const el = document.getElementById(id);
    if (!scroller || !el) return;
    const navHeight = navRef.current?.offsetHeight || 0;
    const top =
      el.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop -
      navHeight -
      8;
    scroller.scrollTo({ top: Math.max(0, top), behavior: smooth ? "smooth" : "auto" });
  };

  const hasConsult = !!consult;
  useEffect(() => {
    const scroller = scrollRef.current;
    const nav = navRef.current;
    if (!scroller || !nav) return undefined;
    let frame = 0;
    const pick = () => {
      frame = 0;
      if (Date.now() < jumpLock.current) return;
      const line = scroller.getBoundingClientRect().top + nav.offsetHeight + 12;
      const present = NAV.map((n) => document.getElementById(n.id)).filter(Boolean);
      if (!present.length) return;
      const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
      let current = present[0].id;
      for (const el of present) {
        if (el.getBoundingClientRect().top <= line) current = el.id;
      }
      setActiveNav(atBottom ? present[present.length - 1].id : current);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(pick);
    };
    const onScrollEnd = () => {
      jumpLock.current = 0;
    };
    pick();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    scroller.addEventListener("scrollend", onScrollEnd);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      scroller.removeEventListener("scrollend", onScrollEnd);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [hasConsult]);

  const seedDraft = useSeedDraft(visitId);
  const away =
    !!consult &&
    consult.isToday &&
    !consult.readOnly &&
    !consult.finalized &&
    isBeforeConsult(consult.status);
  const seedRequested = useRef(false);
  useEffect(() => {
    if (!away || seedRequested.current) return;
    seedRequested.current = true;
    seedDraft.mutate();
  }, [away, seedDraft]);
  const rxReady = !away || seedDraft.isSuccess;

  const consultLocked = !!((consult?.finalized && !consult?.editingMine) || consult?.readOnly);
  const autoSavable = !consultLocked && ((dx.dirty && !dx.stale) || !!pendingParams);
  const saveHeldRef = useRef(saveHeld);
  saveHeldRef.current = saveHeld;
  useEffect(() => {
    if (!autoSavable || holding || dx.saving) return undefined;
    const timer = setTimeout(
      () =>
        saveHeldRef
          .current({ auto: true })
          .catch((e) => showToast(`Autosave failed: ${e.message}`)),
      CONSULT_AUTOSAVE_MS,
    );
    return () => clearTimeout(timer);
  }, [autoSavable, holding, dx.saving, dx.text, pendingParams]);

  useEffect(() => {
    if (!hasConsult) return;
    const draft = readDraft(visitId);
    const fields = Object.keys(draft.fields).filter((k) => DRAFT_LABEL[k]);
    if (consultLocked) {
      clearDraftFields(visitId);
      setRestored({});
    } else if (fields.length) {
      setRestorePrompt({ fields, values: draft.fields });
    } else {
      setRestored({});
    }
    if (draft.nav && NAV.some((n) => n.id === draft.nav)) {
      requestAnimationFrame(() => {
        scrollToSection(draft.nav, false);
        setActiveNav(draft.nav);
      });
    }
  }, [hasConsult, visitId, consultLocked]);

  useEffect(() => {
    if (hasConsult) writeDraftNav(visitId, activeNav);
  }, [activeNav, hasConsult, visitId]);

  useEffect(() => {
    const nav = tabsRef.current;
    const button = nav?.querySelector(`[data-nav="${activeNav}"]`);
    if (!nav || !button) return;
    const left =
      button.getBoundingClientRect().left - nav.getBoundingClientRect().left + nav.scrollLeft;
    if (left < nav.scrollLeft) nav.scrollLeft = left - 8;
    else if (left + button.offsetWidth > nav.scrollLeft + nav.clientWidth) {
      nav.scrollLeft = left + button.offsetWidth - nav.clientWidth + 8;
    }
  }, [activeNav]);

  if (isLoading) {
    return (
      <div className="gf lab-room consult-room">
        <div className="cbody">
          <div className="csec">
            <LoadingRows page label="Opening the consult" rows={8} />
          </div>
        </div>
      </div>
    );
  }
  if (isError || !consult) {
    return (
      <div className="gf lab-room consult-room">
        <LabEmpty
          icon={TriangleAlert}
          title="Unable to open this consult"
          action={{ label: "Try again", onClick: () => refetch() }}
        >
          {errorText(error)}
        </LabEmpty>
      </div>
    );
  }

  const badge = CATEGORY_BADGE[consult.category];
  const { summary } = consult.header;
  const draftState =
    holding || writing > 0
      ? "Saving…"
      : pendingWork.some((k) => !NEEDS_DOCTOR.has(k))
        ? "Unsaved changes"
        : lastSavedAt
          ? `Draft · saved ${clock(lastSavedAt)}`
          : "Draft";
  // A finalized visit is read-only — the log only moves forward, so a correction
  // is an addendum, never an edit (plan §9).
  //
  // So is another consultant's patient. The queue's "Waiting for another
  // consultant" column exists so the floor can be seen whole, and opening one
  // from there is expected; writing to it is not. The server decides which it
  // is and refuses the writes either way — this only keeps the page from
  // offering an action that would come back 403.
  const otherConsultant = !!consult.readOnly;
  const editing = !!consult.editingMine;
  const readOnly = (consult.finalized && !editing) || otherConsultant;

  const jump = (id) => {
    setActiveNav(id);
    jumpLock.current = Date.now() + 1000;
    scrollToSection(id, true);
  };

  return (
    <div className="gf lab-room consult-room">
      <StationBar
        icon={<Ico as={Stethoscope} size={16} />}
        title={consult.name}
        sub={[ageSex(consult), consult.fileNo].filter(Boolean).join(" · ")}
        showStations={false}
        tools={
          <span
            className={`badge ${otherConsultant ? "b-amb" : readOnly ? "b-grn" : "b-blu"}`}
            title={
              otherConsultant
                ? `${consult.readOnlyOwner || "Another consultant"} is assigned to this patient`
                : undefined
            }
          >
            <Ico as={otherConsultant ? Eye : readOnly ? CircleCheck : FileText} size={12} />
            {otherConsultant
              ? `Read-only · ${consult.readOnlyOwner || "another consultant"}'s patient`
              : readOnly
                ? "Finalized"
                : draftState}
          </span>
        }
      >
        {consult.inRoom && !otherConsultant && (
          <button
            type="button"
            className="station-bar-btn"
            disabled={releaseConsult.isPending}
            onClick={() =>
              leave(() => {
                flushCarePlan.current?.();
                releaseConsult.mutate(visitId, {
                  onSuccess: () => navigate("/giniflow/station/doctor"),
                  onError: (e) => showToast(e?.response?.data?.error || "Could not release"),
                });
              })
            }
          >
            <Ico as={LogOut} /> Save &amp; step out
          </button>
        )}
        <button
          type="button"
          className="station-bar-btn consult-back"
          onClick={() => leave(() => navigate("/giniflow/station/doctor"))}
        >
          <Ico as={ArrowLeft} /> Patients
        </button>
      </StationBar>

      {!otherConsultant && editing && (
        <div className="fin-top-edit">
          <ConsultEditBar
            onBeforeSave={saveHeld}
            visitId={visitId}
            consult={consult}
            onToast={showToast}
            onSaved={openPrint}
          />
        </div>
      )}
      {!otherConsultant && !editing && consult.finalized && (
        <FinalizedBar
          visitId={visitId}
          consult={consult}
          onToast={showToast}
          onEditOpened={() => jump("s-rx")}
          onPrint={openPrint}
          printing={printState?.phase === "preparing"}
        />
      )}

      <TestsDueRibbon visitId={visitId} station="doctor" enabled={!readOnly} onToast={showToast} />

      {/* One scroll region, as the prototype's #bodyScroll is: the top rail
          stays put and everything below it scrolls together. `.gf` is
          height:100vh/overflow:hidden, so a station screen that declares no
          scroll container simply clips. */}
      <div className="cscroll" ref={scrollRef}>
        <div className="chead">
          <div className="chead__card">
            <div className="chead__who">
              <span
                className="chead__av"
                style={{ background: avatarColour(consult.patientId) }}
                aria-hidden="true"
              >
                {initials(consult.name)}
              </span>
              <div className="chead__main">
                <div className="chead__chips">
                  <strong>Visit {consult.visitNumber ?? "—"}</strong>
                  {badge && (
                    <span className={`badge ${badge.cls}`}>
                      <Ico as={badge.icon} size={11} /> {badge.label}
                    </span>
                  )}
                  <StabilityChip stability={consult.stability} detail />
                  <RecentConsultChip recent={consult.recentConsult} detail />
                </div>
                <div className="ch-line">
                  {[doctorLabel(consult.doctorName), consult.sdName && `${consult.sdName} (SD)`]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>
              <div className="ch-sum">
                <MarkerGroup
                  icon={CircleCheck}
                  tone="g"
                  label="in control"
                  group={summary.inControl}
                />
                <MarkerGroup icon={TrendingUp} tone="r" label="worse" group={summary.worse} />
                <MarkerGroup icon={TriangleAlert} tone="a" label="watch" group={summary.watch} />
              </div>
            </div>
            {!otherConsultant && (
              <div className="ch-tiles">
                <HeadTile icon={Clock} label="Checked in" value={clock(consult.checkedInAt)} />
                <HeadTile
                  icon={CalendarClock}
                  label="Last visit"
                  value={consult.header.lastVisitDate || "First visit"}
                />
                <HeadTile
                  icon={FileCheck2}
                  label="Reports"
                  value={reportsText(consult)}
                  note={!consult.testsPending && consult.missingResults?.join(", ")}
                />
                <HeadTile
                  icon={Pill}
                  label="Compliance"
                  value={
                    consult.header.compliancePct == null ? "—" : `${consult.header.compliancePct}%`
                  }
                />
              </div>
            )}
            {consult.blockedReason && (
              <div className="ch-blocked">
                <Ico as={Ban} /> {consult.blockedReason}
              </div>
            )}
          </div>
        </div>

        <div className="cnav" ref={navRef}>
          <nav className="cnav__tabs" ref={tabsRef} aria-label="Consult sections">
            {navItems.map((n) => (
              <button
                type="button"
                key={n.id}
                data-nav={n.id}
                className={activeNav === n.id ? "on" : undefined}
                aria-current={activeNav === n.id ? "true" : undefined}
                onClick={() => jump(n.id)}
              >
                <Ico as={n.icon} /> {n.label}
              </button>
            ))}
          </nav>
          <div className="cnav__acts">
            {!consult.finalized && (
              <PrintRxButton
                visitId={visitId}
                doctor="sd"
                patientName={consult.name}
                label="Print draft"
                className="cnav-act"
                onToast={showToast}
              />
            )}
            <button
              type="button"
              className="cnav-act"
              disabled={readOnly || saveRequested}
              onClick={saveAll}
            >
              <Ico as={Save} size={13} /> {saveRequested ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              className="cnav-act cnav-act--main"
              disabled={(!consult.finalized && readOnly) || !!printState}
              title={
                consult.finalized
                  ? "Open the prescription to print"
                  : "Save, then finalize — the prescription is made when you finalize"
              }
              onClick={saveAndPrint}
            >
              <Ico as={Printer} size={13} />{" "}
              {printState?.phase === "preparing" ? "Preparing…" : "Save & Print"}
            </button>
          </div>
        </div>

        <div className="cbody">
          {/* An addition, not a replacement: everything below still renders. */}
          {away && <PatientAwayNote patient={consult} />}
          {!readOnly && !consult.finalized && rxReady && FAST_PATH_STATUSES.has(consult.status) && (
            <FastPathBar
              visitId={visitId}
              consult={consult}
              draft={draft}
              onDone={(r) => {
                showToast(
                  `Finished — ${r.medicines} medicine${r.medicines === 1 ? "" : "s"} to the pharmacy${
                    r.testsRepeated?.length
                      ? `, ${r.testsRepeated.length} tests at the next visit`
                      : ""
                  }`,
                );
                showFinalized();
              }}
              onToast={showToast}
            />
          )}
          <ProposalsStrip
            proposals={consult.proposals}
            draftItems={draft?.items || []}
            onDecide={onDecide}
            readOnly={readOnly}
          />
          <PlanSuggestions
            visitId={visitId}
            readOnly={readOnly}
            deciding={decideSuggestion.isPending}
            onDecide={onDecideSuggestion}
          />
          <OverviewSection
            consult={consult}
            onTile={setTrendMarker}
            diagnosisEditor={dx}
            readOnly={readOnly}
            onToast={showToast}
          />
          <VisitSummarySection visitId={visitId} onToast={showToast} />
          <VisitNewPatientWorkup
            patientId={consult.patientId}
            appointmentId={consult.appointmentId}
            visitId={visitId}
            mode="auto"
            variant="station"
          />
          <PatientHistorySection
            key={`history-${consult.patientId}`}
            patientId={consult.patientId}
            variant="consult"
          />
          <ComplaintsSection
            historyOnRx={consult.historyOnRx}
            restored={restored}
            flushRef={flushHistory}
            visitId={visitId}
            readOnly={readOnly}
            onToast={showToast}
            onUnsaved={markUnsaved}
          />
          <LabsSection
            consult={consult}
            onTrend={(l) =>
              setTrendMarker({ key: l.test, label: l.test_name || l.test, unit: l.unit })
            }
          />
          <PastPrescriptionsSection
            key={`past-rx-${visitId}`}
            visitId={visitId}
            patientName={consult.name}
            onToast={showToast}
          />
          <VisitNotesSection
            key={`visit-notes-${consult.patientId}`}
            patientId={consult.patientId}
            patientName={consult.name}
            variant="consult"
            onError={showToast}
          />
          <RxParameterSection
            visitId={visitId}
            readOnly={readOnly}
            onToast={showToast}
            onPendingSave={setPendingParams}
          />
          <RxTextSection
            field="notes"
            key={`rx-notes-${visitId}`}
            visitId={visitId}
            readOnly={readOnly}
            onToast={showToast}
            onUnsaved={markUnsaved}
            flushRef={flushRxNotes}
          />
          {rxReady ? (
            <RxSection
              visitId={visitId}
              readOnly={readOnly}
              onToast={showToast}
              onUnsaved={markUnsaved}
              autoSaveMs={CONSULT_AUTOSAVE_MS}
              flushRef={flushRxRow}
            />
          ) : (
            <MedicinesLoading
              error={
                seedDraft.isError
                  ? seedDraft.error?.response?.data?.error ||
                    "The current medicines could not be loaded"
                  : null
              }
              onRetry={() => seedDraft.mutate()}
            />
          )}
          <TestsSection
            restored={restored}
            visitId={visitId}
            consult={consult}
            readOnly={readOnly}
            onToast={showToast}
            onUnsaved={markUnsaved}
          />
          <ProceduresSection visitId={visitId} readOnly={readOnly} onToast={showToast} />
          <MedCardSection visitId={visitId} onToast={showToast} />
          <AdviceSection
            key={`advice-${planVersion}`}
            restored={planVersion ? null : restored}
            flushRef={flushAdvice}
            visitId={visitId}
            readOnly={readOnly}
            onToast={showToast}
            onUnsaved={markUnsaved}
          />
          <CarePlanSection
            key={`plan-${planVersion}`}
            restored={planVersion ? null : restored}
            consult={consult}
            visitId={visitId}
            onToast={showToast}
            flushRef={flushCarePlan}
            onSave={onSavePlan}
            saving={saveCarePlan.isPending}
            readOnly={readOnly}
            onNextVisit={setNextVisitDate}
          />
          <RxTextSection
            key={`rx-follow-up-${visitId}`}
            field="followUp"
            visitId={visitId}
            readOnly={readOnly}
            onToast={showToast}
            onUnsaved={markUnsaved}
            flushRef={flushFollowUp}
          />
          <RxTextSection
            key={`rx-referral-${visitId}`}
            field="referral"
            visitId={visitId}
            readOnly={readOnly}
            onToast={showToast}
            onUnsaved={markUnsaved}
            flushRef={flushReferral}
          />
          <CertificateSection
            key={visitId}
            visitId={visitId}
            patientId={consult.patientId}
            onToast={showToast}
            onUnsaved={markUnsaved}
          />

          {otherConsultant ? (
            <div className="fin-done">
              <strong>
                <Ico as={Eye} /> Read-only
              </strong>{" "}
              — {consult.readOnlyOwner || "another consultant"} is assigned to this patient. You are
              seeing their consult so the floor can be read whole; only the assigned consultant can
              write to it.
            </div>
          ) : readOnly || editing || !rxReady ? null : (
            <FinalizeBar
              vitalsNote={vitalsOpenNote(consult)}
              requestRef={requestFinalize}
              visitId={visitId}
              nextVisitDate={nextVisitDate}
              onOpen={() => flushCarePlan.current?.()}
              onBeforeFinalize={saveHeld}
              onToast={showToast}
              onDone={(r, { print } = {}) => {
                showToast(
                  r.nextDoctor
                    ? `Finalized — the patient now goes to ${r.nextDoctor}`
                    : `Finalized — ${r.medicines} medicine${r.medicines === 1 ? "" : "s"} to the pharmacy`,
                );
                showFinalized();
                if (print) openPrint();
              }}
            />
          )}
        </div>
      </div>

      {trendMarker && (
        <TrendModal
          visitId={visitId}
          patient={consult}
          marker={trendMarker}
          onClose={() => setTrendMarker(null)}
        />
      )}
      {confirmLeave && (
        <div className="modal-back" onClick={() => setConfirmLeave(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Leave with work in hand?</h3>
            <p className="modal-body">
              The draft is saved — every medicine already in the list and the care plan are kept and
              will be here when you come back. What is not saved:
              <span className="fin-gap">
                {pendingWork.map((k) => UNSAVED_LABEL[k]).join(" · ")}.
              </span>
            </p>
            <div className="modal-acts">
              <button className="st-btn st-btn-grn" onClick={() => setConfirmLeave(null)}>
                Keep editing
              </button>
              <button
                className="st-btn st-btn-g"
                onClick={() => {
                  const go = confirmLeave;
                  clearDraftFields(visitId);
                  setConfirmLeave(null);
                  go();
                }}
              >
                Discard &amp; leave
              </button>
            </div>
          </div>
        </div>
      )}
      {printState?.phase === "preparing" && (
        <div className="modal-back">
          <div className="modal-card" role="status" aria-live="polite">
            <h3 className="modal-title">Preparing the prescription…</h3>
            <p className="modal-body">
              The PDF is made just after finalizing. This usually takes a few seconds.
            </p>
          </div>
        </div>
      )}
      {printState?.phase === "ready" && (
        <PdfViewerModal
          printable
          src={{
            url: printState.url,
            mimeType: "application/pdf",
            fileName: `Prescription — ${consult.name || "patient"}`,
            title: `Prescription — ${consult.name || "patient"}`,
          }}
          onClose={closePrint}
        />
      )}
      {restorePrompt && (
        <div className="modal-back">
          <div
            className="modal-card"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="restore-title"
          >
            <h3 className="modal-title" id="restore-title">
              Unsaved changes found
            </h3>
            <p className="modal-body">
              These were being written when the page closed or reloaded, and had not reached the
              server:
              <span className="fin-gap">
                {restorePrompt.fields.map((k) => DRAFT_LABEL[k]).join(" · ")}.
              </span>
            </p>
            <div className="modal-acts">
              <button
                className="st-btn st-btn-g"
                onClick={() => {
                  clearDraftFields(visitId);
                  setRestorePrompt(null);
                  setRestored({});
                }}
              >
                Discard
              </button>
              <button
                className="st-btn st-btn-grn"
                autoFocus
                onClick={() => {
                  setRestored(restorePrompt.values);
                  setRestorePrompt(null);
                }}
              >
                Keep editing
              </button>
            </div>
          </div>
        </div>
      )}
      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Ban,
  Bandage,
  Bell,
  Check,
  CircleCheck,
  Clock,
  ConciergeBell,
  FlaskConical,
  Footprints,
  House,
  MapPin,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  SearchX,
  Square,
  Stethoscope,
  TriangleAlert,
  UserPlus,
} from "lucide-react";
import Ico from "../../components/giniflow/Ico";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { validCounterDate } from "../../components/billing/counter/CounterDate";
import {
  useArrivals,
  useArrivalAction,
  useWalkInSearch,
  useCheckInWalkIn,
  useReceptionHealthray,
  useHealthrayBill,
  useArrivalBill,
  useCommitArrivalBill,
  useBackForTests,
} from "../../queries/hooks/useGiniflowReception";
import { useQueryClient } from "@tanstack/react-query";
import { useGiniflowLive } from "../../queries/hooks/useGiniflowLive";
import { useApprovalsWaiting } from "../../queries/hooks/useApprovals";
import {
  useGiniflowPauseVisit,
  useGiniflowResumeVisit,
} from "../../queries/hooks/useGiniflowQueue";
import StationBar from "../../components/giniflow/StationBar";
import BillingDesk, { DESK_TABS } from "../../components/billing/counter/BillingDesk";
import TokenQueue from "../../components/giniflow/TokenQueue";
import { errorOf } from "../../components/billing/format";
import CheckInTokenField from "../../components/giniflow/CheckInTokenField";
import { useSetToken } from "../../queries/hooks/useGiniflowTokens";
import { parseToken } from "../../../shared/giniflowTokens.js";
import { BillBadge } from "../../components/billing/counter/PatientList";
import { approvedRefundText, useRefundsToPay } from "../../components/billing/counter/RefundsBoard";
import { receptionBillHref } from "../../components/billing/counter/billHref";
import {
  ConsultantChangesAlert,
  consultantChangeText,
  useConsultantChangesToSettle,
} from "../../components/billing/counter/ConsultantChange";
import { useCounterPatients, useDeskSettings } from "../../queries/hooks/useBilling";
import "../../styles/giniflow-station.css";
import "../../components/giniflow/StationBar.css";
import useAuthStore from "../../stores/authStore";
import useDebounced from "../../hooks/useDebounced";
import { CAPABILITIES as CAPS, hasCapability } from "../../../shared/permissions.js";
import CancelTestControl from "../../components/giniflow/CancelTestControl";
import UrgentCancelControl from "../../components/giniflow/UrgentCancelControl";
import LabOnlyDialog from "../../components/giniflow/LabOnlyDialog";
import HomeSampleDialog, {
  HomeSampleFields,
  emptyHomeAnswer,
  homePayload,
  homeProblemsNow,
} from "../../components/giniflow/HomeSampleDialog";
import { useSaveHomeSample } from "../../queries/hooks/useHomeSample";
import { REFUND_TOAST_MS, TOAST_MS } from "../../lib/testCancelText.js";
import ConfirmModal from "../../components/ui/ConfirmModal";
import OrderedServicesPanel from "../../components/billing/OrderedServicesPanel";
import StationNotice from "../../components/giniflow/StationNotice";
import JourneyBuilder, {
  AddStepRow,
  TestPicker,
  VisitTypePicker,
  minutesOf,
} from "../../components/giniflow/JourneyBuilder";
import ArrivalBill, {
  arrivalBlocker,
  arrivalButtonText,
  arrivalPayload,
  arrivalReady,
  emptyArrivalChoices,
} from "../../components/giniflow/ArrivalBill";
import { useFlowStepCatalog, useFlowVisitTypes } from "../../queries/hooks/useFlow";
import { stepPassesConditions } from "../../../shared/giniflowConditions.js";
import {
  columnForStatus,
  hasNotStarted,
  isSampleBreak,
  pauseReasonLabel,
} from "../../../shared/giniflowStatus.js";
import { useGiniflowTimeline } from "../../queries/hooks/useGiniflowBoard";
import { rupeesFromPaise } from "../../../shared/labPayment.js";
import {
  dropUnbilledTestSteps,
  requiredStepsFirst,
  testsBeforeDoctors,
} from "../../../shared/journeyOrder.js";
import { categoryColor, categoryLabel } from "../../../shared/patientCategories.js";
import {
  useJourneyPlan,
  useArriveForAppointment,
  useCheckIn,
  useJourney,
  useJourneyStep,
} from "../../queries/hooks/useGiniflowJourney";
import {
  DESK_CONSULT_CHOICES,
  keepsForChoice,
  onlineConsultChoice,
} from "../../../shared/directConsult.js";
import { labOnlyJourney, labOnlyKeepsStep, withProcedure } from "../../../shared/labOnly.js";
import { homeStillNeeded } from "../../../shared/homeCollectors.js";
import VisitTypeChange from "../../components/giniflow/reception/VisitTypeChange";
import LabSiteControl from "../../components/giniflow/LabSiteControl";
import ConsultChoiceControl from "../../components/giniflow/ConsultChoiceControl";
import ConsultTypePicker from "../../components/giniflow/ConsultTypePicker";
import { useLabSite } from "../../queries/hooks/useLabSite";
import PrintRxButton from "../../components/giniflow/PrintRxButton";
import NewPatientModal from "../../components/flow/NewPatientModal";
import { toEntryDigits } from "../../../shared/phone.js";
import SearchBox from "../../components/ui/SearchBox";
import LoadingRows from "../../components/giniflow/LoadingRows";
import LabSection, { LabEmpty } from "../../components/giniflow/lab/LabSection";
import ReceptionTabs, {
  RECEPTION_TAB as TAB,
} from "../../components/giniflow/reception/ReceptionTabs";
import ArrivalTiles, {
  ARRIVAL_SECTION,
  ARRIVAL_SECTION_ICONS,
} from "../../components/giniflow/reception/ArrivalTiles";
import PaneSection, { PaneNote } from "../../components/giniflow/reception/PaneSection";
import ArrivalToolbar from "../../components/giniflow/reception/ArrivalToolbar";
import ArrivalCard, {
  LateChip,
  arrivalIdentity,
} from "../../components/giniflow/reception/ArrivalCard";
import ArrivalPanelHead from "../../components/giniflow/reception/ArrivalPanelHead";
import JourneyStops, {
  FloorStops,
  JourneySummary,
} from "../../components/giniflow/reception/JourneyStops";
import "../../components/giniflow/lab/labRoom.css";
import "../../components/giniflow/reception/reception.css";

// Arrived and done. They stay on the floor list — the desk is asked about them
// — but they are not in the building.
const FINISHED_STATUSES = ["dispensed", "exited"];

const clock = (iso) =>
  iso
    ? new Date(iso).toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Kolkata",
      })
    : "—";

const identity = arrivalIdentity;

const registrationPrefill = (term) => {
  const digits = term.replace(/\D/g, "");
  if (/^p_\d+$/i.test(term)) return { ref_no: term.toUpperCase() };
  if (digits.length >= 6 && digits.length === term.replace(/[\s+-]/g, "").length)
    return { phone: toEntryDigits(digits) };
  return { name: term };
};

const visitCategory = (a) => {
  const booked = a.bookingType || "";
  if (/tele|online|video/i.test(booked)) return { label: "Online", cls: "b-pu" };
  if (a.walkIn) return { label: "Walk-in", cls: "b-amb" };
  if (/investigat|lab|test/i.test(booked)) return { label: "Tests only", cls: "b-tl" };
  if (/follow|f\/?u|review/i.test(booked)) return { label: "Follow-up", cls: "b-blu" };
  if (/^\s*new\b/i.test(booked)) return { label: "New", cls: "b-grn" };
  return booked ? { label: booked, cls: "b-ink" } : null;
};

const ARRIVAL_FILTERS = [
  { key: "all", label: "All", match: () => true },
  {
    key: "for_appointment",
    label: "Mark arrived for appointment",
    icon: Bell,
    match: (a) => Boolean(a.awaitsAppointment),
  },
  {
    key: "lab_only",
    label: "Lab only",
    icon: FlaskConical,
    match: (a) => a.samplesOnly || visitCategory(a)?.label === "Tests only",
  },
  { key: "home", label: "Home collection", icon: House, match: (a) => a.homeCollection },
  {
    key: "follow_up",
    label: "Follow-up",
    match: (a) => /follow|f\/?u|review/i.test(a.bookingType || ""),
  },
  { key: "new", label: "New", match: (a) => /^\s*new\b/i.test(a.bookingType || "") },
  { key: "walk_in", label: "Walk-in", icon: Footprints, match: (a) => a.walkIn },
];

// The arrival itself: which visit this is, and the stops it will take. Opened by
// "✓ Arrived" and by a walk-in check-in — nothing is written until it is
// confirmed. docs/gini-flow/29-RECEPTION-JOURNEY-PLAN.md
//
// A walk-in has no visit yet when this opens: it is created by the same press
// that plans it, so backing out of the panel leaves the patient exactly as they
// were found, with nothing on the floor to undo.
const inJourneyOrder = (list, requires = {}) =>
  requiredStepsFirst(testsBeforeDoctors(list), {
    requiresOf: (s) => requires[s.catalogId] || null,
  });

const BILL_SETTLED = ["ok", "no_tests", "procedures_only"];

const withBilledSteps = (planned, bill = null, requires = {}) => {
  const billed = bill?.steps || [];
  const ids = new Set(billed.map((b) => b.catalogId));
  const list = BILL_SETTLED.includes(bill?.status) ? dropUnbilledTestSteps(planned, ids) : planned;
  if (!billed.length) return inJourneyOrder(list, requires);
  const rest = list.filter((s) => !ids.has(s.catalogId));
  const merged = billed.map((b) => {
    const existing = list.find((s) => s.catalogId === b.catalogId);
    return existing
      ? {
          ...existing,
          billedIn: b.billedIn,
          ...(b.tests ? { tests: b.tests, billedTests: b.billedTests } : {}),
        }
      : { ...b, source: "auto" };
  });
  const vitalsAt = rest.findIndex((s) => s.catalogId === "vitals");
  if (vitalsAt < 0) {
    const inPlace = list.map((s) => merged.find((m) => m.catalogId === s.catalogId) || s);
    const added = merged.filter((m) => !list.some((s) => s.catalogId === m.catalogId));
    const after = inPlace.findIndex((s) => s.catalogId === "check_in") + 1;
    return inJourneyOrder(
      [...inPlace.slice(0, after), ...added, ...inPlace.slice(after)],
      requires,
    );
  }
  const at = vitalsAt + 1;
  return inJourneyOrder([...rest.slice(0, at), ...merged, ...rest.slice(at)], requires);
};

const billNote = (bill, loading, labOnly = false) => {
  const addTests = labOnly ? "add the tests on the bill" : "add tests by hand";
  if (loading) return "Checking the HealthRay bill for lab and machine tests…";
  if (!bill) return null;
  if (bill.status === "ok") {
    const parts = [];
    if (bill.labTests.length) parts.push(`${bill.labTests.length} lab test(s)`);
    if (bill.machines.length) parts.push(bill.machines.join(", "));
    return `✓ Added from the HealthRay bill: ${parts.join(" + ")} — tests not on the bill were left out; collect the payment on the Bill tab before the lab can start`;
  }
  if (bill.status === "procedures_only")
    return `✓ From the HealthRay bill: ${bill.procedure.name} — a procedure, no lab or machine tests; test steps were left out of the journey`;
  if (bill.status === "no_tests")
    return "Today's HealthRay bill has no lab or machine tests — test steps were left out of the journey";
  if (bill.status === "blocked")
    return bill.blockedUntil
      ? null
      : `Couldn't read the HealthRay bill just now — ${addTests} if the patient has any, or try again shortly`;
  if (bill.status === "loading")
    return "Checking the HealthRay bill — another bill is being read; test steps are kept until it's in";
  if (bill.status === "no_bill")
    return "No HealthRay bill for today yet — test steps are kept and checked once the bill is in";
  if (bill.status === "no_patient") return "This patient is not linked to HealthRay yet";
  return `Could not read the HealthRay bill — ${addTests} if the patient has any`;
};

const CONSULT_CHAIN = ["with_sd", "with_doctor"];

const consultWaitingFor = ({ awaitsAppointment: waiting }) =>
  waiting?.booking || (waiting?.billedDoctor ? `${waiting.billedDoctor.name} · billed` : null);

const arrivingForConsult = (arrival) => {
  const doctor = arrival.assignedDoctorId ? null : arrival.awaitsAppointment?.billedDoctor;
  return {
    ...arrival,
    forAppointment: true,
    ...(doctor ? { assignedDoctorId: doctor.id, assignedDoctorName: doctor.name } : {}),
  };
};

function CheckInPanel({ arrival, onClose, onDone, onFailed, onNote, fromBill = false }) {
  const { data: visitTypes = [] } = useFlowVisitTypes();
  const [visitTypeId, setVisitTypeId] = useState(arrival.suggestedVisitTypeId || null);
  const [labOnlyChosen, setLabOnlyChosen] = useState(false);
  const forAppointment = Boolean(arrival.forAppointment && arrival.awaitsAppointment);
  const bookedLabOnly = Boolean(arrival.samplesOnly) && !forAppointment;
  const samplesOnly = bookedLabOnly || labOnlyChosen;
  const [steps, setSteps] = useState(null);
  const bookedDoctor = useAuthStore((st) =>
    (st.doctorsList || []).find((d) => d.id === arrival.assignedDoctorId),
  );
  const seesChiefOnly = !arrival.consultsDirect && bookedDoctor?.chief_step === true;
  const defaultChoice = seesChiefOnly
    ? arrival.otherDoctors?.length
      ? "both"
      : "chief"
    : "consultant";
  const [consultChoice, setConsultChoice] = useState(defaultChoice);
  const choiceTouched = useRef(false);
  useEffect(() => {
    if (!choiceTouched.current) setConsultChoice(defaultChoice);
  }, [defaultChoice]);
  const visitType = (visitTypes || []).find((t) => t.id === visitTypeId) || null;
  const onlineChoice = visitType?.for_online
    ? onlineConsultChoice(!arrival.consultsDirect && bookedDoctor?.chief_step === true)
    : null;
  const pickedDoctorId = Number(
    (steps || []).find((s) => s.chainStatus === "with_doctor" && s.staffId)?.staffId,
  );
  const pickedDoctor = useAuthStore((st) =>
    (st.doctorsList || []).find((d) => d.id === pickedDoctorId),
  );
  const movesToChief =
    pickedDoctor?.chief_step === true &&
    pickedDoctorId !== arrival.assignedDoctorId &&
    !arrival.twoConsults &&
    !samplesOnly;
  const [pickedChiefChoice, setPickedChiefChoice] = useState(
    arrival.otherDoctors?.length ? "both" : "chief",
  );
  const deskChoice = movesToChief && pickedChiefChoice === "both" ? "both" : consultChoice;
  const planChoice = onlineChoice || (arrival.twoConsults ? "both" : deskChoice);
  // Answers to the template's conditions. Only the keys this type's template
  // actually uses ever appear, and every one starts true: the journey a desk
  // sees on open is the journey they saw before this gate existed, and saying
  // "no tests today" is now one tick instead of deleting five rows.
  const [conditions, setConditions] = useState({});
  const labType = (visitTypes || []).find((t) => t.for_lab_only) || null;
  const pickableTypes = useMemo(
    () => (visitTypes || []).filter((t) => !t.for_lab_only),
    [visitTypes],
  );
  const { data: labPlan } = useJourneyPlan(bookedLabOnly ? labType?.id : null);
  const { data: typePlan } = useJourneyPlan(visitTypeId);
  const savedLab = bookedLabOnly && labPlan?.length > 0;
  const waitingLab = bookedLabOnly && !!labType && labPlan === undefined;
  const plan = waitingLab ? undefined : savedLab ? labPlan : typePlan;
  const checkIn = useCheckIn();
  const arriveForAppointment = useArriveForAppointment();
  const alreadyHad = useMemo(
    () => new Set(forAppointment ? arrival.awaitsAppointment.have : []),
    [forAppointment, arrival],
  );
  const checkInWalkIn = useCheckInWalkIn();
  const setToken = useSetToken();
  const saving =
    checkIn.isPending ||
    checkInWalkIn.isPending ||
    arriveForAppointment.isPending ||
    setToken.isPending;
  const savedToken = arrival.token ?? null;
  const [tokenDraft, setTokenDraft] = useState(savedToken === null ? "" : String(savedToken));
  const canAssignToken = hasCapability(
    useAuthStore((st) => st.currentDoctor?.role),
    CAPS.GINIFLOW_TOKEN_ASSIGN,
  );
  const canBill = useCanBill();
  const { data: deskSettings } = useDeskSettings({ enabled: canBill });
  const billHere = !fromBill && canBill && deskSettings?.bill_at_check_in === true;
  const [billFor, setBillFor] = useState(null);
  const [arrivalChoices, setArrivalChoices] = useState(emptyArrivalChoices);
  const [arrivalError, setArrivalError] = useState(null);
  const { data: labSite } = useLabSite(forAppointment ? null : arrival.visitId);
  const homeNow = labSite ? labSite.site === "home" : arrival.homeCollection;
  const asksHome = Boolean(
    !forAppointment && arrival.visitId && homeNow && arrival.homeRecordsOn && !arrival.homeRecord,
  );
  const saveHome = useSaveHomeSample();
  const [homeAnswer, setHomeAnswer] = useState(emptyHomeAnswer);
  const [homeSaved, setHomeSaved] = useState(false);
  const [homeTouched, setHomeTouched] = useState(false);
  const homeProblems = asksHome && !homeSaved ? homeProblemsNow(homeAnswer, { brief: true }) : {};
  const homeMissing = Object.keys(homeProblems).length > 0;
  const billVisitId = billFor || arrival.visitId;
  const journeyPlan = useDebounced(
    useMemo(
      () => (billFor ? null : { visitTypeId, steps: steps || [] }),
      [billFor, visitTypeId, steps],
    ),
    300,
  );
  const { data: bill, isLoading: billLoading } = useHealthrayBill(arrival.patientId);
  const stepsBill = useRef(null);
  const arrivalBill = useArrivalBill(
    billVisitId,
    {
      skip: arrivalChoices.skip,
      add: arrivalChoices.add.map((item) => item.id),
      remove: arrivalChoices.remove.map((item) => item.id),
      plan: journeyPlan,
    },
    billHere &&
      (Boolean(billFor) ||
        (steps !== null &&
          journeyPlan?.steps === steps &&
          !billLoading &&
          stepsBill.current === (bill || null))),
  );
  const commitArrivalBill = useCommitArrivalBill();
  const billRef = useRef(null);
  billRef.current = bill || null;
  const { data: catalog = [] } = useFlowStepCatalog();
  const requires = useRef({});
  requires.current = Object.fromEntries(
    catalog.filter((c) => c.machine_requires_before).map((c) => [c.id, c.machine_requires_before]),
  );
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const notYetDone = (list) => list.filter((s) => !s.catalogId || !alreadyHad.has(s.catalogId));
  const forPatient = (list) =>
    forAppointment
      ? notYetDone(list)
      : samplesOnly
        ? withProcedure(
            labOnlyJourney(list, catalogRef.current, {
              withLeg: labOnlyChosen && !bookedLabOnly,
              saved: savedLab,
            }),
            stepsBill.current?.procedure,
            { only: stepsBill.current?.status === "procedures_only" },
          )
        : list;

  useEffect(() => {
    if (!bill) return;
    stepsBill.current = bill;
    setSteps((current) => current && forPatient(withBilledSteps(current, bill, requires.current)));
  }, [bill]);

  const askable = useMemo(
    () =>
      [...new Set((plan || []).filter((p) => p.conditionKey).map((p) => p.conditionKey))].filter(
        (k) => k !== "needs_chief",
      ),
    [plan],
  );

  useEffect(() => {
    setConditions(Object.fromEntries(askable.map((k) => [k, true])));
  }, [askable, visitTypeId]);

  // The template loads when the TYPE or an ANSWER changes — never merely because
  // the query refetched. A refetch on window focus, or the invalidation another
  // panel causes, would otherwise throw away everything reception had edited and
  // check the patient in on a journey they did not build.
  const loadedFor = useRef(null);
  const answerKey = `${visitTypeId}|${askable.map((k) => `${k}:${conditions[k] !== false}`).join(",")}|${planChoice}|${samplesOnly && catalog.length > 0}|${savedLab}`;
  useEffect(() => {
    if (!plan || loadedFor.current === answerKey) return;
    loadedFor.current = answerKey;
    // A consultant the booking already named is filled in, so the desk confirms
    // rather than picks from an empty box — and so an assignment that already
    // exists is not quietly replaced by a blank.
    const preassigned = (step) =>
      step.chainStatus === "with_doctor" && arrival.assignedDoctorId
        ? { staffId: String(arrival.assignedDoctorId), staffName: arrival.assignedDoctorName }
        : step.chainStatus === "with_sd" && onlineChoice === "chief" && arrival.assignedDoctorId
          ? { staffId: String(arrival.assignedDoctorId), staffName: arrival.assignedDoctorName }
          : step.chainStatus === "with_sd" && arrival.assignedSdId
            ? { staffId: String(arrival.assignedSdId), staffName: arrival.assignedSdName }
            : null;
    stepsBill.current = billRef.current;
    setSteps((current) => {
      // Toggling an answer rebuilds the template half of the list, so the edits
      // already made to the steps that survive have to be carried across —
      // otherwise answering "no dietitian" would also silently reset the
      // consultant the desk had just chosen three rows above.
      const kept = new Map(
        (current || []).filter((s) => s.source === "template").map((s) => [s.catalogId, s]),
      );
      const template = plan
        .filter((p) => p.included && stepPassesConditions(p, conditions))
        .filter((p) => keepsForChoice(p, planChoice))
        .filter((p) => !samplesOnly || labOnlyKeepsStep(p))
        .map((p) => {
          const base = { ...p, ...(preassigned(p) || {}) };
          const prev = kept.get(p.catalogId);
          return prev
            ? { ...base, minutes: prev.minutes, staffId: prev.staffId, staffName: prev.staffName }
            : base;
        });
      return forPatient(
        withBilledSteps(
          [
            ...template,
            // Steps the desk added by hand survive a change of type: retyping an
            // X-Ray because they corrected the visit type is how a screen gets
            // abandoned.
            ...(current || []).filter((s) => s.source === "added" || s.source === "custom"),
          ],
          billRef.current,
          requires.current,
        ),
      );
    });
  }, [plan, answerKey, arrival, conditions]);

  const consultSteps = useMemo(
    () => (plan || []).filter((p) => p.included && CONSULT_CHAIN.includes(p.chainStatus)),
    [plan],
  );
  const choiceKeepsConsult = (choice) => consultSteps.some((p) => keepsForChoice(p, choice));
  const showConsultChoice =
    seesChiefOnly &&
    !arrival.twoConsults &&
    !visitType?.for_online &&
    !samplesOnly &&
    consultSteps.length > 0;

  const showPickedChiefChoice =
    movesToChief &&
    !billFor &&
    !visitType?.for_online &&
    consultSteps.some((p) => p.chainStatus === "with_sd" && keepsForChoice(p, "chief"));

  useEffect(() => {
    if (consultChoice !== "both" && consultSteps.length && !choiceKeepsConsult(consultChoice))
      setConsultChoice("both");
  }, [consultSteps]);

  const list = steps || [];
  const consultantMissing =
    !arrival.assignedDoctorId &&
    list.some((s) => s.chainStatus === "with_doctor") &&
    !list.some((s) => s.chainStatus === "with_doctor" && s.staffId);
  const consultingDoctorId =
    arrival.assignedDoctorId ||
    Number(list.find((s) => s.chainStatus === "with_doctor" && s.staffId)?.staffId) ||
    null;
  const consultingDoctor = useAuthStore((st) =>
    (st.doctorsList || []).find((d) => d.id === consultingDoctorId),
  );
  const asksToken =
    canAssignToken &&
    consultingDoctor?.token_queue === true &&
    list.some((s) => CONSULT_CHAIN.includes(s.chainStatus));
  const typedToken = parseToken(tokenDraft);
  const tokenError = asksToken ? (typedToken.error ?? null) : null;
  const arrivalPreview = billHere ? arrivalBill.data : null;
  const billsAtArrival = Boolean(arrivalPreview?.outstanding);
  const arrivalBusy =
    commitArrivalBill.isPending || (arrivalBill.isFetching && arrivalBill.isPlaceholderData);
  const billPending = billHere && Boolean(billVisitId) && !arrivalBill.data && !arrivalBill.isError;
  const blocked =
    saving ||
    saveHome.isPending ||
    homeMissing ||
    arrivalBusy ||
    !list.length ||
    consultantMissing ||
    Boolean(tokenError) ||
    (billsAtArrival && !arrivalReady(arrivalPreview, arrivalChoices));
  const laterBlocked =
    saving ||
    homeMissing ||
    arrivalBusy ||
    !list.length ||
    consultantMissing ||
    Boolean(tokenError);
  const lockedBecause = ({ withBill = true } = {}) => {
    if (saving) return "Checking in…";
    if (saveHome.isPending) return "Saving the home sample…";
    if (homeMissing)
      return `Home sample — still needed: ${homeStillNeeded(homeProblems).join(", ")}`;
    if (arrivalBusy || billPending) return "Working out the bill — wait a moment";
    if (!list.length) return "Add at least one step to the journey";
    if (consultantMissing) return "Choose the consultant on the consultation step";
    if (tokenError) return tokenError;
    if (withBill && billsAtArrival) return arrivalBlocker(arrivalPreview, arrivalChoices);
    return null;
  };
  const minutes = minutesOf(list);
  const journeyBlocker = !list.length || consultantMissing ? lockedBecause() : null;
  const note = billNote(bill, billLoading, samplesOnly);
  const noteTone = bill?.status === "ok" ? "ok" : bill?.status === "blocked" ? "warn" : "info";
  const doneBy = new Date(Date.now() + minutes * 60000).toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
  });

  const submit = async (sendWhatsapp, { bill: withBill = true } = {}) => {
    try {
      if (asksHome && !homeSaved) {
        await saveHome.mutateAsync({
          visitId: arrival.visitId,
          ...homePayload(homeAnswer, { brief: true }),
        });
        setHomeSaved(true);
      }
      let visitId = arrival.visitId;
      if (!visitId) {
        const created = await checkInWalkIn.mutateAsync({
          patientId: arrival.patientId,
          appointmentId: arrival.appointmentId,
        });
        // The sync, or another desk, moved them past reception while this panel
        // was open. Planning a journey onto that visit would only earn a 409.
        if (created.unchanged) {
          onNote(
            `${arrival.name} was already checked in — ${String(created.status || "").replace(/_/g, " ")}`,
          );
          onClose();
          return;
        }
        visitId = created.visitId;
      }
      const r = await (forAppointment ? arriveForAppointment : checkIn).mutateAsync({
        visitId,
        visitTypeId,
        steps: list,
        sendWhatsapp: forAppointment ? false : sendWhatsapp,
      });
      const tokenFailure = await saveToken(visitId);
      const billed =
        withBill && billsAtArrival && arrival.visitId ? await collectAtArrival(visitId) : false;
      const stayOpen = billHere && Boolean(visitId) && !billed;
      if (stayOpen) setBillFor(visitId);
      onDone({ ...arrival, visitId }, r, sendWhatsapp, stayOpen);
      if (tokenFailure) onNote(tokenFailure);
    } catch (e) {
      onFailed(e);
    }
  };

  const saveToken = async (visitId) => {
    if (!asksToken || typedToken.token === savedToken) return null;
    try {
      await setToken.mutateAsync({ visitId, token: typedToken.token });
      return null;
    } catch (e) {
      return `${arrival.name} is checked in, but the token was not saved: ${errorOf(e, "try again")}. Set it on the Chief tokens tab.`;
    }
  };

  const collectAtArrival = async (visitId) => {
    setArrivalError(null);
    try {
      const done = await commitArrivalBill.mutateAsync({
        visitId,
        ...arrivalPayload(arrivalPreview, arrivalChoices),
      });
      onNote(
        `${arrival.name}: bill ${done.billNo || "saved"} — ${done.status === "final" ? "paid and final" : "paid, still a draft"}${done.notFinal ? ` (${done.notFinal})` : ""}`,
      );
      return true;
    } catch (e) {
      const changed = e?.response?.data?.code === "amount_changed";
      setArrivalError(
        changed
          ? "The amount changed while checking in — check the new total, then collect."
          : `${arrival.name} is checked in, but the payment was not taken: ${e?.response?.data?.error || "try again"}.`,
      );
      if (changed) setArrivalChoices((c) => ({ ...c, paid: {} }));
      return false;
    }
  };

  const collectAfterCheckIn = async () => {
    if (await collectAtArrival(billFor)) onClose();
  };

  return (
    <div
      className="detail-overlay"
      onMouseDown={(e) => {
        const busy = saving || saveHome.isPending || commitArrivalBill.isPending;
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="detail-pane ci-pane" role="dialog" aria-label="Check in">
        <ArrivalPanelHead arrival={arrival} category={visitCategory(arrival)} onClose={onClose} />

        <div className="dp-scroll">
          <div className="dp-inner">
            {forAppointment && (
              <PaneNote icon={CircleCheck} role="status">
                Arrived for their appointment
                {consultWaitingFor(arrival) ? ` — ${consultWaitingFor(arrival)}` : ""}. The lab
                stops already done stay done; the stops below are added after them.
              </PaneNote>
            )}
            {billFor && (
              <PaneNote icon={CircleCheck} tone="ok" role="status">
                {arrival.name} is checked in —{" "}
                {billsAtArrival
                  ? "collect below, or open their bill."
                  : "open their bill to take the payment."}
              </PaneNote>
            )}
            {!forAppointment &&
              arrival.visitId &&
              (homeNow || (steps || []).some((s) => s.catalogId === "blood_sample")) && (
                <LabSiteControl visitId={arrival.visitId} atCheckIn />
              )}
            {asksHome && (
              <section
                className="ci-home"
                aria-label="Home collection — ask the patient"
                onBlur={(e) => {
                  if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) {
                    setHomeTouched(true);
                  }
                }}
              >
                <div className="ci-home__title">
                  <Ico as={House} /> Home collection — ask the patient
                </div>
                {homeSaved ? (
                  <p className="ci-home-need" role="status">
                    Home sample saved.
                  </p>
                ) : (
                  <HomeSampleFields
                    value={homeAnswer}
                    onChange={setHomeAnswer}
                    problems={homeProblems}
                    showErrors={homeTouched}
                    withNote={false}
                    sampleOnly
                  />
                )}
              </section>
            )}
            <PaneSection title="What is this visit?">
              <VisitTypePicker
                visitTypes={pickableTypes}
                visitTypeId={visitTypeId}
                onTypeChange={(id) => {
                  setLabOnlyChosen(false);
                  setVisitTypeId(id);
                }}
                labOnly={samplesOnly}
                labOnlyMinutes={minutes}
                onLabOnly={
                  bookedLabOnly || forAppointment
                    ? undefined
                    : () => {
                        setLabOnlyChosen(true);
                        const testsType = pickableTypes.find((t) => t.for_tests);
                        if (testsType) setVisitTypeId(testsType.id);
                      }
                }
                askable={askable}
                conditions={conditions}
                onConditionChange={(key, value) => setConditions((c) => ({ ...c, [key]: value }))}
              />
            </PaneSection>
            {arrival.twoConsults && !visitType?.for_online && !samplesOnly && (
              <PaneNote icon={Stethoscope} role="status">
                Booked with two doctors today: {arrival.assignedDoctorName}
                {arrival.otherDoctors?.length ? ` and ${arrival.otherDoctors.join(", ")}` : ""}.
                Both consultations are on this journey.
              </PaneNote>
            )}
            {showConsultChoice && (
              <ConsultTypePicker
                value={consultChoice}
                onChange={(choice) => {
                  choiceTouched.current = true;
                  setConsultChoice(choice);
                }}
                patient={arrival}
                chiefName={bookedDoctor.name}
                unavailable={DESK_CONSULT_CHOICES.map((c) => c.value).filter(
                  (choice) => !choiceKeepsConsult(choice),
                )}
              />
            )}

            {showPickedChiefChoice && (
              <ConsultTypePicker
                value={pickedChiefChoice}
                onChange={setPickedChiefChoice}
                patient={arrival}
                chiefName={pickedDoctor.name}
                hint={`Set because ${pickedDoctor.name} is the consultant. Change it only if this patient's plan is different.`}
                unavailable={arrival.otherDoctors?.length ? ["chief"] : []}
              />
            )}

            {movesToChief && !billFor && (
              <PaneNote icon={Stethoscope} role="status">
                {pickedDoctor.name} sees patients at the Chief Endocrinologist station. This journey
                will go to the Chief queue when you check in
                {arrival.assignedDoctorName
                  ? `, and the booking moves from ${arrival.assignedDoctorName}`
                  : ""}
                .
              </PaneNote>
            )}

            {asksToken && !billFor && (
              <CheckInTokenField
                value={tokenDraft}
                onChange={setTokenDraft}
                error={tokenError}
                doctorName={consultingDoctor.short_name || consultingDoctor.name}
                disabled={saving}
              />
            )}

            {note && (
              <PaneNote icon={bill?.status === "ok" ? CircleCheck : FlaskConical} tone={noteTone}>
                {note}
              </PaneNote>
            )}
            <JourneyBuilder steps={list} onChange={setSteps} labOnly={samplesOnly} />

            {consultantMissing && (
              <PaneNote icon={TriangleAlert} tone="warn" role="alert">
                No consultant is booked for {arrival.name}. Choose one on the consultant step before
                checking in.
              </PaneNote>
            )}
            {arrival.phone && !forAppointment && !billFor && list.length > 0 && (
              <PaneSection title="WhatsApp preview" meta="Sent only if you choose to">
                <p className="ci-msg">
                  🏥 Gini Advanced Care
                  <br />
                  Namaste {(arrival.name || "").split(" ")[0]} — file {arrival.fileNo || "—"}
                  <br />
                  Est. visit: ~{minutes} min · Done by ~{doneBy}
                </p>
              </PaneSection>
            )}
            {billHere && billVisitId && (
              <ArrivalBill
                preview={arrivalPreview}
                isLoading={arrivalBill.isLoading}
                isError={arrivalBill.isError}
                choices={arrivalChoices}
                onChange={setArrivalChoices}
                error={arrivalError}
                visitId={billVisitId}
              />
            )}
          </div>
        </div>

        {billFor ? (
          <div className="dp-foot">
            {billsAtArrival && (
              <button
                type="button"
                className="btn-full st-btn st-btn-grn"
                disabled={arrivalBusy || !arrivalReady(arrivalPreview, arrivalChoices)}
                onClick={collectAfterCheckIn}
              >
                {commitArrivalBill.isPending ? (
                  "Collecting…"
                ) : (
                  <>
                    <Ico as={Check} size={13} />
                    {arrivalButtonText(arrivalPreview, arrivalChoices, true)}
                  </>
                )}
              </button>
            )}
            <Link
              className={`${billsAtArrival ? "" : "btn-full "}st-btn ${billsAtArrival ? "st-btn-g" : "st-btn-grn"}`}
              to={receptionBillHref({ visit: billFor })}
            >
              Open bill <Ico as={ArrowRight} size={13} />
            </Link>
            <button type="button" className="st-btn st-btn-g" onClick={onClose}>
              Close
            </button>
          </div>
        ) : (
          <div className="dp-foot">
            {!homeMissing && journeyBlocker && (
              <p className="ci-foot__why" id="ci-blocked">
                {journeyBlocker}
              </p>
            )}
            {homeMissing && (
              <p className="ci-home-need ci-foot__why" role="status">
                Home sample — still needed: {homeStillNeeded(homeProblems).join(", ")}
              </p>
            )}
            <button
              type="button"
              className="btn-full st-btn st-btn-grn"
              disabled={blocked}
              aria-describedby={!homeMissing && journeyBlocker ? "ci-blocked" : undefined}
              title={blocked ? lockedBecause() || undefined : undefined}
              onClick={() => submit(false)}
            >
              {saving || commitArrivalBill.isPending ? (
                "Checking in…"
              ) : billPending ? (
                "Working out the bill…"
              ) : (
                <>
                  <Ico as={Check} size={13} />
                  {billsAtArrival
                    ? arrivalButtonText(arrivalPreview, arrivalChoices, false)
                    : forAppointment
                      ? "Arrived for appointment"
                      : arrival.phone
                        ? "Check in only"
                        : "Check in"}
                </>
              )}
            </button>
            {arrival.phone && !forAppointment && (
              <button
                type="button"
                className="st-btn st-btn-g"
                disabled={blocked}
                title={blocked ? lockedBecause() || undefined : undefined}
                onClick={() => submit(true)}
              >
                {billsAtArrival ? "Same + send WhatsApp" : "Check in + send WhatsApp"}
              </button>
            )}
            {billsAtArrival && (
              <button
                type="button"
                className="st-btn st-btn-g"
                disabled={laterBlocked}
                title={laterBlocked ? lockedBecause({ withBill: false }) || undefined : undefined}
                onClick={() => submit(false, { bill: false })}
              >
                Check in only — bill later
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// The stops a patient still has, opened from their row. An ECG or an X-Ray has
// no board column, so nothing but this can complete it — the board would show
// them "with the consultant" for the whole time they were at the X-Ray.
function ProceduresPanel({ arrival, onClose }) {
  const canBill = useCanBill();
  return (
    <div className="detail-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="detail-pane ci-pane" role="dialog" aria-label="Procedures">
        <ArrivalPanelHead
          arrival={arrival}
          facts={[{ icon: Bandage, text: "Procedures priced for this patient" }]}
          onClose={onClose}
        />
        <div className="dp-scroll">
          <div className="dp-inner">
            <PaneSection title="Procedures">
              <OrderedServicesPanel
                station="reception"
                visitId={arrival.visitId}
                readOnly={!canBill}
              />
            </PaneSection>
          </div>
        </div>
      </div>
    </div>
  );
}

function BackForTestsPanel({ arrival, onClose, onNote }) {
  const [tests, setTests] = useState([]);
  const send = useBackForTests();
  const submit = () =>
    send.mutate(
      { visitId: arrival.visitId, tests },
      {
        onSuccess: () => {
          onNote(
            `${arrival.name} is back for tests — ${tests.join(", ")} sent to Payments and the lab`,
          );
          onClose();
        },
        onError: (e) =>
          onNote(e?.response?.data?.error || "Could not send the patient back for tests"),
      },
    );
  return (
    <div
      className="detail-overlay"
      onMouseDown={(e) => e.target === e.currentTarget && !send.isPending && onClose()}
    >
      <div className="detail-pane ci-pane" role="dialog" aria-label="Back for tests">
        <ArrivalPanelHead
          arrival={arrival}
          facts={[
            { icon: MapPin, text: arrival.statusLabel },
            { icon: FlaskConical, text: "Tests ordered after the visit" },
          ]}
          onClose={onClose}
          closeDisabled={send.isPending}
        />
        <div className="dp-scroll">
          <div className="dp-inner">
            <PaneNote icon={RotateCcw}>
              The visit reopens for these tests only. Consultation, Rx desk and pharmacy stay done;
              the patient exits again once the reports are in.
            </PaneNote>
            <PaneSection title="Tests to do">
              <TestPicker picked={tests} onChange={setTests} withMachines />
            </PaneSection>
          </div>
        </div>
        <div className="dp-foot">
          <button
            type="button"
            className="btn-full st-btn st-btn-grn"
            disabled={!tests.length || send.isPending}
            onClick={submit}
          >
            {send.isPending
              ? "Sending…"
              : tests.length
                ? `Send back for ${tests.length} test${tests.length === 1 ? "" : "s"}`
                : "Choose a test to send back for"}
          </button>
          <button
            type="button"
            className="st-btn st-btn-g"
            disabled={send.isPending}
            onClick={onClose}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

const proceduresText = (services) =>
  `${services.count} procedure${services.count === 1 ? "" : "s"} · ₹${rupeesFromPaise(services.total)}`;

function JourneyPanel({ arrival, onClose, onNote }) {
  const { data, isLoading } = useJourney(arrival.visitId);
  const { data: timeline } = useGiniflowTimeline(arrival.visitId);
  const step = useJourneyStep();
  const { data: catalog = [] } = useFlowStepCatalog();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(null);
  const steps = data?.steps || [];
  const canEdit = !!data && !data.finished;
  const [ordering, setOrdering] = useState(null);
  const sampleDone = steps.some((s) => s.catalogId === "blood_sample" && s.status === "done");
  const addable = catalog
    .filter(
      (c) => (c.id === "blood_sample" && sampleDone) || !steps.some((s) => s.catalogId === c.id),
    )
    .map((c) => (c.id === "blood_sample" && sampleDone ? { ...c, name: `${c.name} again` } : c));
  const addStop = (added) => step.mutate({ action: "add", visitId: arrival.visitId, ...added });
  const drawsBlood = ordering?.catalogId === "blood_sample";
  const orderingTests = ordering?.tests || [];
  const needsTests = drawsBlood && sampleDone && !orderingTests.length;
  const moveStep = (index, by) => {
    const stepIds = steps.map((s) => s.stepId);
    [stepIds[index], stepIds[index + by]] = [stepIds[index + by], stepIds[index]];
    step.mutate({ action: "order", visitId: arrival.visitId, stepIds });
  };
  const skippedCount = steps.filter((s) => s.status === "skipped").length;
  const planColumns = new Set(
    steps.map((s) => s.chainStatus && columnForStatus(s.chainStatus)).filter(Boolean),
  );
  if (planColumns.has("doctor")) planColumns.add("wait_doctor");
  const floorSteps = (timeline?.steps || []).filter((t) => {
    const column = columnForStatus(t.status);
    return column && column !== "checked_in" && !planColumns.has(column);
  });
  const doctorName = arrival.assignedDoctorName || arrival.assignedSdName || null;

  return (
    <div className="detail-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="detail-pane ci-pane" role="dialog" aria-label="Journey">
        <ArrivalPanelHead
          arrival={arrival}
          category={visitCategory(arrival)}
          facts={[
            { icon: Clock, text: arrival.slot },
            { icon: Stethoscope, text: doctorName },
          ]}
          onClose={onClose}
        />

        <div className="dp-scroll">
          <div className="dp-inner">
            {isLoading && <LoadingRows label="Loading the journey" rows={5} />}
            {steps.length > 0 && <JourneySummary journey={data} skippedCount={skippedCount} />}
            {!data?.finished && steps.length > 0 && (
              <ConsultChoiceControl
                visitId={arrival.visitId}
                steps={steps}
                visitStatus={data.visitStatus}
                patient={arrival}
              />
            )}
            {floorSteps.length > 0 && (
              <PaneSection title="On the floor — stops outside this visit's plan" flush>
                <FloorStops stops={floorSteps} timeOf={clock} />
              </PaneSection>
            )}
            {editing && canEdit && (
              <VisitTypeChange arrival={arrival} journey={data} onNote={onNote} />
            )}
            {steps.length > 0 && (
              <PaneSection
                title="Planned stops"
                meta={
                  canEdit && (
                    <button
                      type="button"
                      className="st-btn st-btn-g"
                      aria-pressed={editing}
                      onClick={() => setEditing(!editing)}
                    >
                      {editing ? "Finish editing" : "Edit steps"}
                    </button>
                  )
                }
                flush
              >
                <JourneyStops
                  steps={steps}
                  finished={!!data?.finished}
                  busy={step.isPending}
                  onStatus={(stepId, status) => step.mutate({ action: "status", stepId, status })}
                  editing={editing && canEdit}
                  onMove={moveStep}
                  onRemove={setRemoving}
                />
                {editing && canEdit && (
                  <>
                    <AddStepRow
                      catalog={addable}
                      disabled={step.isPending}
                      onAdd={(added) =>
                        added.machine || added.catalogId === "blood_sample"
                          ? setOrdering(added)
                          : addStop(added)
                      }
                    />
                    <p className="rec-jr-hint">
                      A new step goes after the last finished one. Steps already done or in progress
                      can't be removed. Tests paid on a bill are added by themselves. A test added
                      here raises an order for the payment desk.
                    </p>
                  </>
                )}
              </PaneSection>
            )}
            {step.isError && (
              <PaneNote icon={TriangleAlert} tone="warn" role="alert">
                {step.error?.response?.data?.error ||
                  "Could not change the journey — nothing was saved. Try again."}
              </PaneNote>
            )}
            {!isLoading && steps.length === 0 && (
              <LabEmpty icon={Footprints} title="No journey recorded for this visit." />
            )}
          </div>
        </div>
      </div>
      <ConfirmModal
        open={!!ordering}
        variant="brand"
        title={`Add ${ordering?.name}?`}
        message={
          <>
            <p>
              For {arrival.name} ({arrival.fileNo || "no file no"}).{" "}
              {drawsBlood && sampleDone
                ? "The first sample is already done. Choose the new tests: they are ordered, sent to the payment desk, and Lab Collection opens again."
                : drawsBlood
                  ? "The tests you choose are ordered and sent to the payment desk. Choose none to put back only the step."
                  : "The test is ordered and sent to the payment desk. If it is already ordered today, only the step is added."}
            </p>
            {drawsBlood && (
              <div className="gf rec-jr-ask">
                <TestPicker
                  picked={orderingTests}
                  onChange={(tests) => setOrdering({ ...ordering, tests })}
                />
              </div>
            )}
          </>
        }
        confirmLabel={
          !drawsBlood
            ? "Add and order"
            : orderingTests.length
              ? `Order ${orderingTests.length} test${orderingTests.length === 1 ? "" : "s"}`
              : sampleDone
                ? "Choose a test"
                : "Add step only"
        }
        confirmDisabled={needsTests}
        onConfirm={() => {
          addStop(ordering);
          setOrdering(null);
        }}
        onCancel={() => setOrdering(null)}
      />
      <ConfirmModal
        open={!!removing}
        title={`Remove ${removing?.name}?`}
        message={`${removing?.name} will be taken off the journey of ${arrival.name} (${arrival.fileNo || "no file no"}). You can add it again.`}
        confirmLabel="Remove step"
        onConfirm={() => {
          step.mutate({ action: "remove", stepId: removing.stepId });
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}

const canRecordHome = (a) => a.homeCollection && a.homeRecordsOn;

function HomeSampleButton({ arrival, onHome }) {
  if (!canRecordHome(arrival) || !onHome) return null;
  return (
    <button
      type="button"
      className="st-btn st-btn-g ar-home-btn"
      title="Record what the home collection staff reported"
      onClick={() => onHome(arrival)}
    >
      <Ico as={House} size={12} /> Home sample
    </button>
  );
}

const useCanBill = () =>
  hasCapability(
    useAuthStore((st) => st.currentDoctor?.role),
    CAPS.BILLING_DESK,
  );

function useTestsToBill(enabled) {
  const { data } = useCounterPatients("", { enabled });
  return (data?.toBill || []).filter((row) => row.hints?.tests > 0).length;
}

function useBillStates(enabled) {
  const { data } = useCounterPatients("", { enabled });
  return useMemo(
    () =>
      new Map(
        [...(data?.onFloor || []), ...(data?.left || []), ...(data?.notArrived || [])].map(
          (row) => [String(row.visitId), row.bill ?? null],
        ),
      ),
    [data],
  );
}

function BillButton({ visitId, bills }) {
  const canBill = useCanBill();
  if (!canBill || !visitId) return null;
  const key = String(visitId);
  return (
    <>
      {bills?.has(key) && <BillBadge bill={bills.get(key)} />}
      <Link
        className="st-btn st-btn-ghost"
        to={receptionBillHref({ visit: visitId })}
        title="Open this patient's bill on the Bill tab"
      >
        Bill
      </Link>
    </>
  );
}

function ArrivalOnBill({ arrival, onArrive }) {
  return (
    <div className="workflow-note is-warn" role="status">
      <span className="wn-ico">
        <Ico as={Bell} size={16} />
      </span>
      <span>
        <strong>
          {arrival.name} ({arrival.fileNo || "no file no"}) is not marked arrived
        </strong>
        {arrival.slot ? ` — booked ${arrival.slot}` : ""}. Mark them when they are at the desk.
      </span>
      <button type="button" className="st-btn st-btn-grn" onClick={() => onArrive(arrival)}>
        <Ico as={Check} size={12} /> Mark arrived
      </button>
    </div>
  );
}

function ArrivedAfterBill({ ask, onArrive, onLater }) {
  if (!ask) return null;
  const { arrival, billNo } = ask;
  return (
    <ConfirmModal
      open
      variant="brand"
      title={`Has ${arrival.name} arrived?`}
      message={
        <>
          Bill {billNo || ""} is final. {arrival.name} ({arrival.fileNo || "no file no"}) is still
          booked and not marked arrived. Mark them arrived to put them on the floor, or choose
          Coming later to leave their status as it is.
        </>
      }
      confirmLabel={
        <>
          <Ico as={Check} size={12} /> Mark arrived
        </>
      }
      cancelLabel="Coming later"
      focusConfirm
      onConfirm={() => onArrive(arrival)}
      onCancel={onLater}
    />
  );
}

function ExpectedRow({ arrival, onAct, onCheckIn, onHome, busy, bills }) {
  const [reason, setReason] = useState(null);

  if (reason !== null) {
    return (
      <ArrivalCard arrival={arrival} showLabOnly>
        <form
          className="ar-reason"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim().length < 2) return;
            onAct(arrival, "cancel", reason.trim());
            setReason(null);
          }}
        >
          <input
            className="ar-reason-input"
            autoFocus
            value={reason}
            placeholder="Why is it cancelled?"
            onChange={(e) => setReason(e.target.value)}
          />
          <button className="st-btn st-btn-grn" type="submit" disabled={reason.trim().length < 2}>
            Cancel visit
          </button>
          <button className="st-btn st-btn-g" type="button" onClick={() => setReason(null)}>
            Back
          </button>
        </form>
      </ArrivalCard>
    );
  }

  const twin = arrival.alreadyOnFloorAs;
  return (
    <ArrivalCard
      arrival={arrival}
      showLabOnly
      status={<LateChip minutesLate={arrival.minutesLate} />}
      warning={
        twin && (
          <>
            <Ico as={TriangleAlert} size={12} />{" "}
            {`Same name and phone as ${twin.name} (${twin.fileNo}), already on the floor — ${twin.statusLabel}. Check it is not the same person before marking arrived.`}
          </>
        )
      }
    >
      {/* Arriving is no longer one click: reception says what the patient is
          here for first, so the floor and the patient both know. */}
      <button
        type="button"
        className="st-btn st-btn-grn"
        disabled={busy}
        onClick={() => onCheckIn(arrival)}
      >
        <Ico as={Check} size={12} /> Arrived
      </button>
      <button
        type="button"
        className="st-btn st-btn-ghost"
        disabled={busy}
        onClick={() => onAct(arrival, "no-show")}
      >
        No-show
      </button>
      {/* A cancel another station will see has to say why, so it asks before it
          writes rather than after. */}
      <button
        type="button"
        className="st-btn st-btn-ghost"
        disabled={busy}
        onClick={() => setReason("")}
      >
        Cancel
      </button>
      <BillButton visitId={arrival.visitId} bills={bills} />
      <HomeSampleButton arrival={arrival} onHome={onHome} />
    </ArrivalCard>
  );
}

function WalkInPanel({ onClose, onCheckIn, busy }) {
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setTerm(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  const queryClient = useQueryClient();
  const [registering, setRegistering] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const { data, isFetching } = useWalkInSearch(term);
  const results = data?.results || [];

  const showPatient = (patient) => {
    const key = patient.ref_no || patient.file_no || patient.name || "";
    setSearch(key);
    setTerm(key);
    queryClient.invalidateQueries({ queryKey: ["giniflow", "reception", "walk-in-search"] });
  };

  return (
    <div className="wi-panel">
      <div className="wi-head">
        <strong>Walk-in — patient with no appointment</strong>
        <div className="wi-head-acts">
          <button type="button" className="st-btn st-btn-blu" onClick={() => setRegistering({})}>
            <Ico as={UserPlus} size={12} /> New patient
          </button>
          <button type="button" className="st-btn st-btn-g" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
      <div className="sq-search">
        <input
          autoFocus
          value={search}
          aria-label="Search patients by file no, ref no, phone or name"
          placeholder="File no, Ref no (P_…), phone or name"
          onChange={(e) => setSearch(e.target.value)}
        />
        <span className="sqs-count">{isFetching ? "…" : `${results.length} found`}</span>
      </div>

      {term.length < 2 && (
        <div className="wi-note">
          Search the patient first — a walk-in is booked against their existing record, never a new
          one. Someone who has never been here: use New patient to register them, then check them
          in.
        </div>
      )}
      {term.length >= 2 && results.length === 0 && !isFetching && (
        <div className="empty-note wi-empty">
          <span>
            Nobody matches “{term}”. Register them as a new patient, or if they are booked in
            HealthRay for today they come in on their own within about 3 minutes.
          </span>
          <button
            type="button"
            className="st-btn st-btn-blu"
            onClick={() => setRegistering(registrationPrefill(term))}
          >
            <Ico as={UserPlus} size={12} /> Register “{term}” as a new patient
          </button>
        </div>
      )}

      {results.map((p) => (
        <div className="wi-row" key={p.patientId}>
          <div className="ar-who">
            <div className="ar-name">{p.name}</div>
            <div className="ar-meta">{identity(p)}</div>
            {/* A blocked patient is shown, not hidden: reception has to know the
                person in front of them is blocked and why the desk cannot book
                them. The reason itself is redacted for the role by the server. */}
            {p.isBlocked && (
              <div className="wi-blocked">
                <Ico as={Ban} size={12} /> {p.block}
              </div>
            )}
          </div>
          <div className="ar-acts">
            <button
              type="button"
              className="st-btn st-btn-g"
              aria-label={`Edit ${p.name}`}
              onClick={() => setEditingId(p.patientId)}
            >
              <Ico as={Pencil} size={12} /> Edit
            </button>
            {p.isBlocked ? (
              <span className="badge b-red">Blocked</span>
            ) : p.status ? (
              <span className="badge b-ink">Already on today's list — {p.statusLabel}</span>
            ) : (
              <button
                type="button"
                className="st-btn st-btn-grn"
                disabled={busy}
                onClick={() => onCheckIn(p)}
              >
                <Ico as={Check} size={12} /> Check in
              </button>
            )}
          </div>
        </div>
      ))}

      {registering && (
        <NewPatientModal
          initial={registering}
          onClose={() => setRegistering(null)}
          onSaved={(patient) => {
            setRegistering(null);
            showPatient(patient);
          }}
        />
      )}
      {editingId && (
        <NewPatientModal
          patientId={editingId}
          onClose={() => setEditingId(null)}
          onSaved={() => {
            setEditingId(null);
            queryClient.invalidateQueries({ queryKey: ["giniflow", "reception"] });
          }}
        />
      )}
    </div>
  );
}

const matchesTerm = (item, term) => {
  const t = term.trim().toLowerCase();
  return (
    t.length >= 2 &&
    [item.fileNo, item.name].some((v) =>
      String(v || "")
        .toLowerCase()
        .includes(t),
    )
  );
};

function NotInScribe({ items }) {
  if (!items.length) return null;
  return (
    <div className="workflow-note is-warn" role="status">
      <span className="wn-ico">
        <Ico as={TriangleAlert} size={16} />
      </span>
      <div>
        <strong>{items.length} booked in HealthRay, not in Scribe yet.</strong> They appear here on
        their own once the sync catches up. If a name stays on this list for more than 10 minutes,
        tell an administrator.
        <ul className="nis-list">
          {items.map((i) => (
            <li key={i.healthrayId}>
              <strong>{i.name || "Name not given"}</strong> · {i.fileNo || "no UHID"} ·{" "}
              {i.doctor || "no doctor"} · slot {clock(i.slotAt)} · in HealthRay since{" "}
              {clock(i.firstSeenAt)}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function NotFoundHelp({ term, notInScribe }) {
  const pending = notInScribe.find((i) => matchesTerm(i, term));
  return (
    <div className="empty-note">
      {pending
        ? `${pending.name || "This patient"} (${pending.fileNo || "no UHID"}) is booked in HealthRay with ${pending.doctor || "a doctor"} at ${clock(pending.slotAt)} but has not reached Scribe yet. They appear here once the sync catches up.`
        : `Nobody on today's list matches “${term}”. If they are booked in HealthRay for today, they appear here within about 3 minutes. If not, create today's visit in HealthRay first — Scribe takes patients from HealthRay's appointment list.`}
    </div>
  );
}

export function ArrivalsTab({
  data,
  isLoading,
  isError,
  onRetry,
  onAct,
  onCheckedIn,
  onFailed,
  onNote,
  onPauseToggle,
  breakBusy,
  busy,
}) {
  const [walkIn, setWalkIn] = useState(false);
  // The arrival being planned. Nothing is written until it is confirmed.
  const [arriving, setArriving] = useState(null);
  const [journeyFor, setJourneyFor] = useState(null);
  const [proceduresFor, setProceduresFor] = useState(null);
  const [backForTestsFor, setBackForTestsFor] = useState(null);
  const [homeFor, setHomeFor] = useState(null);
  const [labOnlyFor, setLabOnlyFor] = useState(null);
  const [filterKey, setFilterKey] = useState("all");
  const [section, setSection] = useState(ARRIVAL_SECTION.all);
  const [notComingOpen, setNotComingOpen] = useState(true);
  const canBill = useCanBill();
  const bills = useBillStates(canBill);
  const everyone = [
    ...(data?.expected || []),
    ...(data?.onFloor || []),
    ...(data?.notComing || []),
  ];
  const filter = ARRIVAL_FILTERS.find((f) => f.key === filterKey) || ARRIVAL_FILTERS[0];
  const expected = (data?.expected || []).filter(filter.match);
  const onFloor = (data?.onFloor || []).filter(filter.match);
  // The list holds everyone who is not expected and not a no-show, so it counts
  // the patients who have already gone home alongside the ones standing in the
  // building. One number for both read as 89 people on a floor holding 32.
  const notFinished = onFloor.filter((a) => !FINISHED_STATUSES.includes(a.status));
  const onBreak = notFinished.filter((a) => a.paused).length;
  const stillHere = notFinished.length - onBreak;
  const alreadyLeft = onFloor.length - notFinished.length;
  const notComing = (data?.notComing || []).filter(filter.match);
  const searching = (data?.query || "").length >= 2;
  const { data: healthray } = useReceptionHealthray();
  const notInScribe = healthray?.notInScribe?.items || [];
  const toMarkArrived = everyone.filter((a) => a.awaitsAppointment).length;
  const counts = data?.counts || { expected: 0, onFloor: 0, notComing: 0 };
  const shows = (key) => section === ARRIVAL_SECTION.all || section === key;
  const showsExpected = shows(ARRIVAL_SECTION.expected);
  const showsFloor = shows(ARRIVAL_SECTION.floor);
  const showsNotComing =
    section === ARRIVAL_SECTION.notComing || (showsExpected && notComing.length > 0);
  const filtered = filterKey !== "all";
  const clearFilter = filtered
    ? { label: "Clear filter", onClick: () => setFilterKey("all") }
    : null;
  const failed = isError && !data;
  const shownCount =
    (showsExpected ? expected.length : 0) +
    (showsFloor ? onFloor.length : 0) +
    (showsNotComing ? notComing.length : 0);
  const hiddenMatches = searching ? everyone.length - shownCount : 0;

  return (
    <div className="rec-arrivals">
      <div className="lab-queue">
        <ArrivalTiles
          ready={!!data}
          loading={isLoading}
          counts={counts}
          section={section}
          onSection={setSection}
        />
        <ArrivalToolbar
          filters={ARRIVAL_FILTERS}
          filterKey={filterKey}
          onFilter={setFilterKey}
          countOf={(f) => everyone.filter(f.match).length}
          walkIn={walkIn}
          onWalkIn={() => setWalkIn((open) => !open)}
        />

        {toMarkArrived > 0 && filterKey !== "for_appointment" && (
          <div className="workflow-note is-warn" role="status">
            <span className="wn-ico">
              <Ico as={Bell} size={16} />
            </span>
            <span>
              <strong>
                {toMarkArrived} {toMarkArrived === 1 ? "patient needs" : "patients need"} “Arrived
                for appointment”
              </strong>{" "}
              — mark them when they come back to the desk.
            </span>
            <button
              type="button"
              className="st-btn st-btn-g"
              onClick={() => setFilterKey("for_appointment")}
            >
              Show them
            </button>
          </div>
        )}

        {walkIn && (
          <WalkInPanel
            onClose={() => setWalkIn(false)}
            busy={busy}
            // A walk-in has no appointment to infer anything from, so it gets the
            // same question a booked patient gets — and the same promise: the
            // visit is created by the press that plans it, not by this one.
            onCheckIn={(patient) => {
              setWalkIn(false);
              setArriving({
                patientId: patient.patientId,
                appointmentId: patient.appointmentId,
                suggestedVisitTypeId: patient.suggestedVisitTypeId,
                walkIn: true,
                name: patient.name,
                fileNo: patient.fileNo,
                age: patient.age,
                sex: patient.sex,
                phone: patient.phone,
              });
            }}
          />
        )}

        <NotInScribe items={notInScribe} />
        {searching && !isLoading && !everyone.length && (
          <NotFoundHelp term={data.query} notInScribe={notInScribe} />
        )}
        {hiddenMatches > 0 && (
          <div className="workflow-note" role="status">
            <span className="wn-ico">
              <Ico as={SearchX} size={16} />
            </span>
            <span>
              <strong>
                {hiddenMatches} more {hiddenMatches === 1 ? "patient matches" : "patients match"} “
                {data.query}”
              </strong>{" "}
              but the list you chose hides {hiddenMatches === 1 ? "them" : "these"}.
            </span>
            <button
              type="button"
              className="st-btn st-btn-g"
              onClick={() => {
                setFilterKey("all");
                setSection(ARRIVAL_SECTION.all);
              }}
            >
              Show all matches
            </button>
          </div>
        )}

        {failed && (
          <LabEmpty
            icon={TriangleAlert}
            title="Unable to load today's arrivals"
            action={{ label: "Try again", onClick: onRetry }}
          >
            Please try again. If the problem continues, contact an administrator.
          </LabEmpty>
        )}

        {/* Two columns, because the desk uses them differently: Expected is the
          worklist — the people to greet or chase — and On the floor is
          reference, checked when somebody asks "is my father in yet?". Side by
          side, the worklist stays visible while the long list scrolls. */}

        {!failed && (showsExpected || showsFloor) && (
          <div className={`ar-split${showsExpected && showsFloor ? "" : " ar-split--one"}`}>
            {showsExpected && (
              <LabSection
                className="ar-col"
                icon={ARRIVAL_SECTION_ICONS[ARRIVAL_SECTION.expected]}
                tone={ARRIVAL_SECTION.expected}
                title="Expected — not here yet"
                count={expected.length}
              >
                {isLoading ? (
                  <LoadingRows label="Loading expected patients" rows={4} />
                ) : expected.length ? (
                  <ul className="pt-list">
                    {expected.map((a) => (
                      <ExpectedRow
                        key={a.visitId}
                        arrival={a}
                        onAct={onAct}
                        onCheckIn={setArriving}
                        onHome={setHomeFor}
                        busy={busy}
                        bills={bills}
                      />
                    ))}
                  </ul>
                ) : (
                  <LabEmpty
                    icon={searching ? SearchX : CircleCheck}
                    title={
                      searching
                        ? "Nobody expected matches that search."
                        : filtered
                          ? `No ${filter.label} patients still expected.`
                          : "Everyone booked has arrived."
                    }
                    action={clearFilter}
                  />
                )}
              </LabSection>
            )}

            {showsFloor && (
              <LabSection
                className="ar-col"
                icon={ARRIVAL_SECTION_ICONS[ARRIVAL_SECTION.floor]}
                tone={ARRIVAL_SECTION.floor}
                title="On the floor"
                count={onFloor.length}
                detail={
                  onFloor.length
                    ? [
                        `${stillHere} here`,
                        onBreak > 0 && `${onBreak} on break`,
                        alreadyLeft > 0 && `${alreadyLeft} left`,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : null
                }
              >
                {isLoading ? (
                  <LoadingRows label="Loading patients on the floor" rows={6} />
                ) : onFloor.length ? (
                  <ul className="pt-list">
                    {onFloor.map((a) => (
                      <ArrivalCard
                        key={a.visitId}
                        arrival={a}
                        note={
                          a.blockedReason && (
                            <>
                              <Ico as={Ban} size={12} /> {a.blockedReason}
                            </>
                          )
                        }
                        status={
                          <>
                            <span className="ar-where">{a.statusLabel}</span>
                            {/* Check-in is the last moment before an OPD fee is keyed into
                  HealthRay, and the only point a walk-in passes at all — so the
                  scheme is shown here whether or not anyone set it upstream. */}
                            {a.schemeCode && (
                              <span
                                className={`badge b-${categoryColor(a.schemeCode)}`}
                                title={
                                  a.schemeOpdFee !== null
                                    ? `${categoryLabel(a.schemeCode)} — OPD ₹${a.schemeOpdFee}. Key this into HealthRay; Gini cannot set it.`
                                    : `${categoryLabel(a.schemeCode)} — no OPD rate entered for this scheme yet`
                                }
                              >
                                {categoryLabel(a.schemeCode)}
                                {a.schemeOpdFee !== null ? ` · ₹${a.schemeOpdFee}` : ""}
                              </span>
                            )}

                            <span className="ar-since">
                              {a.paused
                                ? `${pauseReasonLabel(a.pausedReason) || "On break"} · on break since ${clock(a.pausedAt)}`
                                : `in since ${clock(a.checkedInAt)}`}
                            </span>
                          </>
                        }
                      >
                        {a.orderedServices && (
                          <button
                            type="button"
                            className="badge b-tl ar-procs"
                            title="Procedures priced for this patient"
                            onClick={() => setProceduresFor(a)}
                          >
                            <Ico as={Bandage} size={12} /> {proceduresText(a.orderedServices)}
                          </button>
                        )}
                        {/* Where they are in their OWN journey, which the columns cannot
                  show: a patient with an ECG and an X-Ray still to do reads the
                  same as one who is nearly finished. */}
                        {/* Shown whether or not a journey exists yet: most patients are
                  checked in by the HealthRay sync and have none, and opening
                  this is what gives them one. A button that appeared only for
                  patients who already had a plan could never seed the ones who
                  did not. */}
                        <button
                          type="button"
                          className="ar-journey"
                          title="Their stops — and tick the ones the board cannot see"
                          onClick={() =>
                            setJourneyFor(journeyFor?.visitId === a.visitId ? null : a)
                          }
                        >
                          {a.journey
                            ? `${a.journey.done}/${a.journey.total}${
                                a.journey.next ? ` · next: ${a.journey.next}` : " · done"
                              }`
                            : "Journey"}
                        </button>
                        {/* The desk sees the patient leave and come back, so the desk is
                  who can say the clocks stop. One control showing the action that
                  applies — never both.

                  This list holds the whole day, not only the people still in the
                  building: on the floor reads "18 here · 61 left". A finished
                  visit has no clock to hold, so it gets no control — the server
                  refuses those with a 409 and a button that only ever errors is
                  worse than no button. */}
                        {a.awaitsAppointment && (
                          <button
                            type="button"
                            className="st-btn st-btn-grn"
                            disabled={busy}
                            title={`They came for tests and now have a consultation${
                              consultWaitingFor(a) ? ` (${consultWaitingFor(a)})` : ""
                            } — add it to their journey`}
                            onClick={() => setArriving(arrivingForConsult(a))}
                          >
                            <Ico as={Check} size={12} /> Arrived for appointment
                          </button>
                        )}
                        {a.canBecomeLabOnly && (
                          <button
                            type="button"
                            className="st-btn st-btn-ghost"
                            disabled={busy}
                            title="Checked in for a doctor by mistake — they are only here for lab tests"
                            onClick={() => setLabOnlyFor(a)}
                          >
                            <Ico as={FlaskConical} size={12} /> Change to lab only
                          </button>
                        )}
                        {FINISHED_STATUSES.includes(a.status) && !a.awaitsAppointment && (
                          <button
                            type="button"
                            className="st-btn st-btn-ghost"
                            title="A test was ordered after the patient left — reopen the visit for it"
                            onClick={() => setBackForTestsFor(a)}
                          >
                            Back for tests
                          </button>
                        )}
                        {!FINISHED_STATUSES.includes(a.status) && a.status !== "back_for_tests" && (
                          <button
                            type="button"
                            className={`st-btn ${a.paused ? "st-btn-grn" : "st-btn-ghost"}`}
                            disabled={breakBusy}
                            title={
                              a.paused && isSampleBreak(a.pausedReason) && hasNotStarted(a.status)
                                ? "Back from their break — they go to the vitals queue and their wait starts now"
                                : hasNotStarted(a.status)
                                  ? a.paused
                                    ? "They are back — their wait starts again from zero, because nobody had seen them yet"
                                    : "They left before anyone saw them — stop their clock until they come back"
                                  : a.paused
                                    ? "They are back — start the clocks again and leave the break out of their waiting time"
                                    : "They have stepped out — hold their clocks until they are back"
                            }
                            onClick={() => onPauseToggle(a)}
                          >
                            <Ico
                              as={a.paused ? Play : hasNotStarted(a.status) ? Square : Pause}
                              size={12}
                            />{" "}
                            {a.paused && isSampleBreak(a.pausedReason)
                              ? "Back"
                              : hasNotStarted(a.status)
                                ? a.paused
                                  ? "Restart"
                                  : "Stop"
                                : a.paused
                                  ? "Resume"
                                  : "Pause"}
                          </button>
                        )}
                        <BillButton visitId={a.visitId} bills={bills} />
                        <PrintRxButton
                          visitId={a.visitId}
                          patientName={a.name}
                          className="st-btn st-btn-ghost"
                          onToast={onNote}
                        />
                        {!FINISHED_STATUSES.includes(a.status) && (
                          <HomeSampleButton arrival={a} onHome={setHomeFor} />
                        )}
                      </ArrivalCard>
                    ))}
                  </ul>
                ) : (
                  <LabEmpty
                    icon={ARRIVAL_SECTION_ICONS[ARRIVAL_SECTION.floor]}
                    title={
                      searching
                        ? "Nobody on the floor matches that search."
                        : filtered
                          ? `No ${filter.label} patients on the floor.`
                          : "Nobody in the building yet."
                    }
                    action={clearFilter}
                  />
                )}
              </LabSection>
            )}
          </div>
        )}

        {!failed && !isLoading && showsNotComing && (
          <LabSection
            icon={ARRIVAL_SECTION_ICONS[ARRIVAL_SECTION.notComing]}
            tone={ARRIVAL_SECTION.notComing}
            title="Not coming"
            detail="no-show or cancelled"
            count={notComing.length}
            open={notComingOpen || !notComing.length}
            onToggle={notComing.length ? () => setNotComingOpen((open) => !open) : null}
          >
            {notComing.length ? (
              <ul className="pt-list">
                {notComing.map((a) => (
                  <ArrivalCard
                    key={a.visitId}
                    arrival={a}
                    status={<span className="ar-where">{a.statusLabel}</span>}
                  >
                    {/* Undo returns them to booked; the desk then presses Arrived. A
                  no-show who turns up is re-checked-in, not un-no-showed. */}
                    <button
                      type="button"
                      className="st-btn st-btn-ghost"
                      disabled={busy}
                      onClick={() => onAct(a, "undo")}
                    >
                      Undo
                    </button>
                  </ArrivalCard>
                ))}
              </ul>
            ) : (
              <LabEmpty
                icon={CircleCheck}
                title={
                  filtered
                    ? `No ${filter.label} patients marked as not coming.`
                    : "No no-shows or cancelled visits today."
                }
                action={clearFilter}
              />
            )}
          </LabSection>
        )}
      </div>

      {journeyFor && (
        <JourneyPanel
          arrival={everyone.find((a) => a.visitId === journeyFor.visitId) || journeyFor}
          onClose={() => setJourneyFor(null)}
          onNote={onNote}
        />
      )}
      {proceduresFor && (
        <ProceduresPanel arrival={proceduresFor} onClose={() => setProceduresFor(null)} />
      )}
      {backForTestsFor && (
        <BackForTestsPanel
          arrival={backForTestsFor}
          onClose={() => setBackForTestsFor(null)}
          onNote={onNote}
        />
      )}

      {labOnlyFor && (
        <LabOnlyDialog arrival={labOnlyFor} onClose={() => setLabOnlyFor(null)} onNote={onNote} />
      )}

      {homeFor && (
        <HomeSampleDialog
          arrival={homeFor}
          onClose={() => setHomeFor(null)}
          onSaved={(message) => {
            setHomeFor(null);
            onNote(message);
          }}
        />
      )}

      {arriving && (
        <CheckInPanel
          key={arriving.visitId || arriving.appointmentId || arriving.patientId}
          arrival={arriving}
          onClose={() => setArriving(null)}
          onFailed={onFailed}
          onNote={onNote}
          onDone={(arrival, result, sentWhatsapp, stayOpen) => {
            if (!stayOpen) setArriving(null);
            onCheckedIn(arrival, result, sentWhatsapp);
          }}
        />
      )}
    </div>
  );
}

const DESK_TAB_KEYS = Object.keys(DESK_TABS);

function useReceptionTab(canBill, canApprove, canCollectPharmacy, canToken) {
  const [params, setParams] = useSearchParams();
  const { data: deskSettings } = useDeskSettings({ enabled: canBill });
  const requested = params.get("tab") || TAB.arrivals;
  const isDesk = DESK_TAB_KEYS.includes(requested);
  const duesOff = deskSettings && !deskSettings.allow_pay_later;
  const tab =
    (isDesk && !canBill) ||
    (requested === DESK_TABS.requests.key && !canApprove) ||
    (requested === DESK_TABS.pharmacy.key && !canCollectPharmacy) ||
    (requested === TAB.tokens && !canToken)
      ? TAB.arrivals
      : requested === DESK_TABS.dues.key && duesOff
        ? DESK_TABS.bill.key
        : isDesk || Object.values(TAB).includes(requested)
          ? requested
          : TAB.arrivals;
  const deskTabs = canBill
    ? [
        DESK_TABS.bill,
        ...(duesOff || (!deskSettings && tab !== DESK_TABS.dues.key) ? [] : [DESK_TABS.dues]),
        DESK_TABS.shift,
        DESK_TABS.refunds,
        DESK_TABS.memberships,
        ...(canApprove ? [DESK_TABS.requests] : []),
        ...(canCollectPharmacy ? [DESK_TABS.pharmacy] : []),
      ]
    : [];

  const setTab = useCallback(
    (key) =>
      setParams((current) => {
        const next = new URLSearchParams(current);
        next.set("tab", key);
        return next;
      }),
    [setParams],
  );

  const deskDate = validCounterDate(params.get("date"));

  const openBill = useCallback(
    (next, options) =>
      setParams(
        { tab: DESK_TABS.bill.key, ...(deskDate ? { date: deskDate } : {}), ...next },
        options,
      ),
    [setParams, deskDate],
  );

  const setDeskDate = useCallback(
    (day) => setParams({ tab: DESK_TABS.bill.key, ...(day ? { date: day } : {}) }),
    [setParams],
  );

  return {
    tab,
    deskTabs,
    setTab,
    openBill,
    deskDate,
    setDeskDate,
    visitId: params.get("visit") || "",
    patientId: params.get("patient") || "",
    billId: params.get("bill") || "",
  };
}

export default function ReceptionStationPage() {
  const canBill = useCanBill();
  const approvals = useApprovalsWaiting();
  const role = useAuthStore((st) => st.currentDoctor?.role);
  const canCollectPharmacy = hasCapability(role, CAPS.PHARMACY_COLLECT);
  const canToken = hasCapability(role, CAPS.GINIFLOW_TOKEN_ASSIGN);
  const desk = useReceptionTab(canBill, approvals.any, canCollectPharmacy, canToken);
  const { tab, setTab } = desk;
  const onDesk = DESK_TAB_KEYS.includes(tab);
  const sentPatient = useLocation().state?.duePatient ?? null;
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [toast, setToast] = useState("");
  const toastTimer = useRef(null);

  // The search runs in Postgres so it reaches the whole day and can match a
  // phone number the browser never receives. Debounced, because every keystroke
  // would otherwise be a query.
  useEffect(() => {
    const t = setTimeout(() => setTerm(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  const {
    data: arrivals,
    isLoading: arrivalsLoading,
    isError: arrivalsFailed,
    refetch: refetchArrivals,
  } = useArrivals(undefined, term);
  const { data: dayArrivals } = useArrivals(undefined, "");
  const [billArriving, setBillArriving] = useState(null);
  const [askArrived, setAskArrived] = useState(null);
  const expectedVisit = (visitId) =>
    (dayArrivals?.expected || []).find((a) => String(a.visitId) === String(visitId)) || null;
  const expectedOnBill =
    tab === DESK_TABS.bill.key && desk.visitId ? expectedVisit(desk.visitId) : null;
  const onBillFinal = (bill) => {
    const arrival = expectedVisit(bill.visit_id);
    if (arrival) setAskArrived({ arrival, billNo: bill.bill_no });
  };
  useGiniflowLive({ date: arrivals?.date });
  const pauseVisit = useGiniflowPauseVisit();
  const resumeVisit = useGiniflowResumeVisit();
  const pauseErr = (e) =>
    showToast(e?.response?.data?.error || "Could not record that — nothing changed");

  const onPauseToggle = (a) => {
    const fresh = hasNotStarted(a.status);
    return a.paused
      ? resumeVisit.mutate(
          { visitId: a.visitId },
          {
            onSuccess: () =>
              showToast(
                fresh
                  ? `▶ ${a.name} is back — in the vitals queue, their wait starts from now`
                  : `▶ ${a.name} resumed — the break is left out of their waiting time`,
              ),
            onError: pauseErr,
          },
        )
      : pauseVisit.mutate(
          { visitId: a.visitId },
          {
            onSuccess: () =>
              showToast(
                fresh
                  ? `⏹ ${a.name} stopped — nobody had seen them yet, so their clock restarts when they return`
                  : `⏸ ${a.name} paused — their clocks are held until they are back`,
              ),
            onError: pauseErr,
          },
        );
  };
  const arrivalAction = useArrivalAction();

  const counts = arrivals?.counts || { expected: 0 };

  const showToast = (msg, ms = TOAST_MS) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), ms);
  };
  useEffect(() => () => clearTimeout(toastTimer.current), []);
  const refundsToPay = useRefundsToPay(canBill, (rows) =>
    showToast(approvedRefundText(rows), REFUND_TOAST_MS),
  );
  const feeChanges = useConsultantChangesToSettle(canBill, (changes) =>
    showToast(consultantChangeText(changes), REFUND_TOAST_MS),
  );
  const testsToBill = useTestsToBill(canBill);
  const [feeFocus, setFeeFocus] = useState(0);

  const failed = (e, fallback) =>
    showToast(e?.response?.data?.detail || e?.response?.data?.error || fallback);

  const ACTION_DONE = {
    arrived: (name) => `✓ ${name} checked in — they are on the floor now`,
    "no-show": (name) => `${name} marked as a no-show — their timer has stopped`,
    cancel: (name) => `${name}'s visit is cancelled — every station can see it`,
    undo: (name) => `${name} is back on the expected list`,
  };

  const onAct = (arrival, action, reason) =>
    arrivalAction.mutate(
      { visitId: arrival.visitId, action, reason },
      {
        onSuccess: (r) =>
          showToast(
            r.unchanged
              ? `${arrival.name} was already there — nothing changed`
              : ACTION_DONE[action](arrival.name),
          ),
        onError: (e) => failed(e, "Could not do that — nothing was changed"),
      },
    );

  // What the desk has to do next, said in the toast: an order raised here is
  // money still to collect, and the patient cannot reach the lab or a machine
  // until this desk clears it.
  const ordersRaised = (raised) => {
    const parts = [];
    if (raised?.labTests?.length) parts.push(`${raised.labTests.length} lab test(s)`);
    const machines = (raised?.machine || []).filter((m) => !m.alreadyThere).length;
    if (machines) parts.push(`${machines} machine test(s)`);
    return parts.length ? ` · ${parts.join(" + ")} to bill on the Bill tab` : "";
  };

  const onCheckedIn = (arrival, result, sentWhatsapp) =>
    showToast(
      result.alreadyPlanned
        ? `${arrival.name} was already checked in — their journey is unchanged`
        : `✓ ${arrival.name} checked in · ${result.totalCount} stops · ~${result.plannedTotalMin} min${ordersRaised(
            result.raised,
          )}${sentWhatsapp && result.whatsappSent ? " · WhatsApp sent" : ""}${result.whatsappRefused ? " · WhatsApp not sent: patient declined messages" : ""}`,
    );

  const tabs = (
    <ReceptionTabs
      tab={tab}
      setTab={setTab}
      deskTabs={desk.deskTabs}
      canToken={canToken}
      arrivalsCount={counts.expected}
      toMarkArrivedCount={
        [
          ...(arrivals?.expected || []),
          ...(arrivals?.onFloor || []),
          ...(arrivals?.notComing || []),
        ].filter((a) => a.awaitsAppointment).length
      }
      refundsCount={refundsToPay}
      requestsCount={approvals.total}
      feeChangesCount={feeChanges.length}
      testsToBillCount={testsToBill}
    />
  );

  return (
    <div className="gf rec-room">
      <StationNotice station="reception" />
      <StationBar
        icon={<Ico as={ConciergeBell} size={16} />}
        title="Reception"
        sub={new Date().toLocaleDateString("en-IN", {
          weekday: "short",
          day: "numeric",
          month: "short",
          year: "numeric",
        })}
        failed={tab === TAB.arrivals && arrivalsFailed}
        tools={
          tab === TAB.arrivals && (
            <SearchBox
              value={search}
              onChange={setSearch}
              label="Search today's arrivals"
              placeholder="Search today — name, file no or phone"
              alwaysOpen
            />
          )
        }
      ></StationBar>

      {onDesk ? (
        <div className="rc-desk">
          <div className="rc-desk__tabs">
            {tabs}
            {tab === DESK_TABS.bill.key && (
              <ConsultantChangesAlert
                count={feeChanges.length}
                onShow={() => setFeeFocus((n) => n + 1)}
              />
            )}
          </div>
          <BillingDesk
            tab={tab}
            visitId={desk.visitId}
            patientId={desk.patientId}
            billId={desk.billId}
            sentPatient={sentPatient}
            onOpen={desk.openBill}
            date={desk.deskDate}
            onDate={desk.setDeskDate}
            feeChanges={feeChanges}
            feeFocus={feeFocus}
            onFinal={onBillFinal}
            arrivalBar={
              expectedOnBill && !billArriving ? (
                <ArrivalOnBill arrival={expectedOnBill} onArrive={setBillArriving} />
              ) : null
            }
          />
        </div>
      ) : (
        <>
          <div className="rc-desk__tabs">{tabs}</div>
          <div className="scroll">
            <div className="inner">
              {tab === TAB.tokens ? (
                <TokenQueue />
              ) : (
                <ArrivalsTab
                  onCheckedIn={onCheckedIn}
                  onFailed={(e) =>
                    failed(e, "Could not check this patient in — nothing was changed")
                  }
                  onNote={showToast}
                  data={arrivals}
                  isLoading={arrivalsLoading}
                  isError={arrivalsFailed}
                  onRetry={() => refetchArrivals()}
                  onAct={onAct}
                  onPauseToggle={onPauseToggle}
                  breakBusy={pauseVisit.isPending || resumeVisit.isPending}
                  busy={arrivalAction.isPending}
                />
              )}
            </div>
          </div>
        </>
      )}

      <ArrivedAfterBill
        ask={askArrived}
        onArrive={(arrival) => {
          setAskArrived(null);
          setBillArriving(arrival);
        }}
        onLater={() => setAskArrived(null)}
      />
      {billArriving && (
        <CheckInPanel
          key={billArriving.visitId}
          arrival={billArriving}
          fromBill
          onClose={() => setBillArriving(null)}
          onDone={(arrival, result, sentWhatsapp) => {
            setBillArriving(null);
            onCheckedIn(arrival, result, sentWhatsapp);
          }}
          onFailed={(e) => failed(e, "Could not check this patient in — nothing was changed")}
          onNote={showToast}
        />
      )}

      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}

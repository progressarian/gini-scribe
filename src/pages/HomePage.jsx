import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { BellRing, CalendarDays, CircleCheck, House, MessageSquare, Search } from "lucide-react";
import { CAPABILITIES, hasAnyCapability, normalizeRole, ROLES } from "../../shared/permissions";
import { requestErrorOf } from "../components/billing/format";
import AlertsPanel from "../components/home/AlertsPanel";
import DoseChangesPanel from "../components/home/DoseChangesPanel";
import HomeHero from "../components/home/HomeHero";
import HomeStats from "../components/home/HomeStats";
import MessagesPanel from "../components/home/MessagesPanel";
import RefillsPanel from "../components/home/RefillsPanel";
import RequestsShell from "../components/medicineRequests/RequestsShell";
import { REFILL_STATES, stateIn } from "../components/medicineRequests/requestStates";
import { patientName } from "../components/medicineRequests/requestText";
import useHomeStats from "../queries/hooks/useHomeStats.js";
import { useRefillDecision } from "../queries/hooks/useMedicineRequests";
import useAlertStore from "../stores/alertStore.js";
import useAuthStore from "../stores/authStore.js";
import useDoseChangeStore from "../stores/doseChangeStore.js";
import useMessagingStore from "../stores/messagingStore.js";
import useRefillStore from "../stores/refillStore.js";
import { toast } from "../stores/uiStore.js";
import "./HomePage.css";

export default function HomePage() {
  const navigate = useNavigate();
  const { currentDoctor } = useAuthStore();
  const { unreadCount, inbox, inboxLoading, setActiveThread, fetchInbox, fetchThread, markRead } =
    useMessagingStore();
  const { alerts, alertsLoading, fetchAlerts } = useAlertStore();
  const {
    requests: refills,
    loading: refillsLoading,
    fetchPending: fetchRefills,
  } = useRefillStore();
  const {
    requests: doseRequests,
    loading: doseLoading,
    fetchPending: fetchDoseRequests,
  } = useDoseChangeStore();
  const refillDecision = useRefillDecision();
  const homeStats = useHomeStats();

  const stats = homeStats.data?.stats || {};
  const mine = homeStats.data?.scope === "mine";
  const rxMo = normalizeRole(currentDoctor?.role) === ROLES.RX_MO;
  const can = (capability) => hasAnyCapability(currentDoctor, capability);
  const canSearch = can([CAPABILITIES.RECEPTION_OPS, CAPABILITIES.OBT_OPS]);
  const canAlerts = !rxMo && can(CAPABILITIES.CLINICAL_WRITE);
  const canRefills = !rxMo && can(CAPABILITIES.REFILLS);
  const canDoseRequests = !rxMo && can(CAPABILITIES.DOSE_REVIEWS);

  const loadPanels = () => {
    if (rxMo) return;
    fetchInbox();
    if (canAlerts) fetchAlerts();
    if (canRefills) fetchRefills();
    if (canDoseRequests) fetchDoseRequests();
  };

  useEffect(() => {
    loadPanels();
  }, [currentDoctor]);

  const refresh = () => {
    homeStats.refetch();
    loadPanels();
  };

  const openMessage = (message) => {
    setActiveThread(message);
    fetchThread(message.patient_id);
    markRead(message.id);
    navigate("/messages");
  };

  const decideRefill = async (request, status, reason) => {
    try {
      await refillDecision.mutateAsync({
        id: request.id,
        status,
        ...(status === "rejected" ? { reject_reason: reason } : {}),
      });
      toast(
        `${patientName(request)}: refill ${stateIn(REFILL_STATES, status).label.toLowerCase()}`,
        "success",
      );
      fetchRefills();
      return true;
    } catch (e) {
      toast(requestErrorOf(e, "Could not update the refill"), "error");
      return false;
    }
  };

  const actions = [
    {
      label: "Search patient",
      icon: Search,
      primary: true,
      hidden: !canSearch,
      onClick: () => navigate("/find"),
    },
  ].filter((action) => !rxMo && !action.hidden);

  const tiles = [
    {
      label: mine ? "Your patients done" : "Done today",
      value: stats.done,
      hint: stats.onFloor ? `${stats.onFloor} on the floor now` : "No one on the floor",
      icon: CircleCheck,
      tone: "green",
      loading: homeStats.isPending,
    },
    {
      label: mine ? "Your appointments" : "Total appointments",
      value: stats.total,
      hint: stats.expected ? `${stats.expected} not here yet` : "No one left to arrive",
      icon: CalendarDays,
      tone: "brand",
      loading: homeStats.isPending,
    },
    {
      label: "Unread messages",
      value: unreadCount,
      hint: unreadCount ? "Not read yet" : "All read",
      icon: MessageSquare,
      tone: unreadCount ? "red" : "brand",
      hidden: rxMo,
    },
    {
      label: "Patient alerts",
      value: alerts.length,
      hint: alerts.length ? "From the patient app" : "Nothing to review",
      icon: BellRing,
      tone: alerts.length ? "amber" : "brand",
      hidden: !canAlerts,
      loading: alertsLoading && !alerts.length,
    },
  ]
    .filter((tile) => !tile.hidden)
    .map((tile) => {
      if (tile.loading) return { ...tile, hint: "Getting the latest numbers" };
      return homeStats.data || tile.value !== undefined
        ? tile
        : { ...tile, hint: "Not loaded yet" };
    });

  const scope = homeStats.data
    ? mine
      ? `Your list · ${homeStats.data.doctor || "you"}`
      : "All doctors"
    : "";

  return (
    <RequestsShell
      icon={House}
      title="Home"
      failed={homeStats.isError}
      onRefresh={refresh}
      refreshing={homeStats.isRefetching}
      loading={homeStats.isPending}
    >
      <div className="hm">
        <HomeHero
          name={currentDoctor?.short_name || currentDoctor?.name}
          scope={scope}
          actions={actions}
        />
        <HomeStats tiles={tiles} />
        <div className="hm-panels">
          {rxMo ? null : (
            <MessagesPanel
              messages={inbox}
              unread={unreadCount}
              loading={inboxLoading}
              onOpen={openMessage}
            />
          )}
          {canAlerts ? <AlertsPanel alerts={alerts} loading={alertsLoading} /> : null}
          {canRefills ? (
            <RefillsPanel requests={refills} loading={refillsLoading} onDecide={decideRefill} />
          ) : null}
          {canDoseRequests ? (
            <DoseChangesPanel requests={doseRequests} loading={doseLoading} />
          ) : null}
        </div>
      </div>
    </RequestsShell>
  );
}

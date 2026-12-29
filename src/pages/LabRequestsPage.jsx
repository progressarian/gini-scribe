import { useId, useState } from "react";
import { FlaskConical, Inbox, RefreshCw, Users } from "lucide-react";
import api from "../services/api.js";
import useAuthStore from "../stores/authStore.js";
import { toast } from "../stores/uiStore.js";
import {
  CAPABILITIES as CAP,
  canWorkStationRole,
  hasAnyCapability,
} from "../../shared/permissions.js";
import { useLabRequestCounts, useLabRequests } from "../queries/hooks/useLabRequests";
import LoadFailed from "../components/billing/reportView/LoadFailed";
import StationQueue, { LAB_ROLE } from "../components/flow/StationQueue.jsx";
import Ico from "../components/giniflow/Ico";
import LoadingRows from "../components/giniflow/LoadingRows";
import StationBar from "../components/giniflow/StationBar";
import LabSection, { LabEmpty } from "../components/giniflow/lab/LabSection";
import { Tile } from "../components/giniflow/lab/LabStageTiles";
import LabViewTabs from "../components/giniflow/lab/LabViewTabs";
import LabRequestCard from "../components/labRequests/LabRequestCard";
import { LAB_REQUEST_STATES, stateOf } from "../components/labRequests/labRequestStates";
import ApproveLabRequestDialog from "../components/requests/ApproveLabRequestDialog.jsx";
import { refreshLabAppRequests } from "../components/requests/labAppRequestShared.js";
import "../styles/flow.css";
import "../styles/giniflow-station.css";
import "../components/giniflow/lab/labRoom.css";
import "../components/billing/reportView/reports.css";
import "../components/billing/reportView/listTable.css";
import "../components/labRequests/labRequests.css";

const HOME_DECIDERS = [CAP.APP_DATE_LAB_DECIDE, CAP.APP_DATE_VISIT_DECIDE];
const VIEWS = [
  { key: "requests", label: "Approvals", icon: Inbox },
  { key: "flow", label: "Live lab queue", icon: Users },
];

const asQuoted = (request) =>
  request.pricing === "estimate"
    ? { ...request, items: null, subtotal: null, est_total: null }
    : request;

function LiveQueue() {
  return (
    <LabSection icon={Users} tone="received" title="Patients at the lab today">
      <div className="flow-root labreq-live">
        <StationQueue role={LAB_ROLE} form="lab" />
      </div>
    </LabSection>
  );
}

function Approvals() {
  const doctor = useAuthStore((s) => s.currentDoctor);
  const [status, setStatus] = useState("pending");
  const [approvingHome, setApprovingHome] = useState(null);
  const requests = useLabRequests(status);
  const counts = useLabRequestCounts();
  const state = stateOf(status);

  const decide = async (request, decision, note) => {
    try {
      await api.patch(`/api/lab-requests/${request.id}`, {
        status: decision,
        review_note: note || null,
        reviewed_by: doctor?.name || doctor?.email || null,
      });
      toast(`${request.patient_name || "Request"}: lab tests ${decision}`, "success");
    } catch (err) {
      toast(err.response?.data?.error || "Could not save the decision. Try again.", "error");
    }
    refreshLabAppRequests();
  };

  return (
    <div
      className={`lab-queue${requests.isPlaceholderData ? " is-stale" : ""}`}
      aria-busy={requests.isFetching}
    >
      <div className="stats lab-tiles" role="group" aria-label="Filter the requests">
        {LAB_REQUEST_STATES.map(({ key, ...tile }) => (
          <Tile
            key={key}
            {...tile}
            ready={Boolean(counts.data)}
            loading={counts.isLoading}
            value={counts.data?.[key]}
            pressed={status === key}
            onPress={() => setStatus(key)}
          />
        ))}
      </div>
      {requests.isError ? (
        <LoadFailed
          title="Unable to load the requests"
          error={requests.error}
          onRetry={requests.refetch}
        />
      ) : !requests.data ? (
        <div className="lab-stage">
          <LoadingRows page label="Loading the requests" rows={6} />
        </div>
      ) : (
        <LabSection
          icon={state.icon}
          tone={state.tone}
          title={status === "all" ? "All requests" : `${state.label} requests`}
          count={requests.isPlaceholderData ? undefined : requests.data.length}
        >
          {requests.data.length ? (
            <div className="labreq-grid">
              {requests.data.map((request) => (
                <LabRequestCard
                  key={request.id}
                  request={request}
                  decidesHome={hasAnyCapability(doctor, HOME_DECIDERS)}
                  onDecide={decide}
                  onApproveHome={(home) => setApprovingHome(asQuoted(home))}
                />
              ))}
            </div>
          ) : (
            <LabEmpty
              icon={FlaskConical}
              title={status === "all" ? "No lab requests yet" : `No ${status} requests`}
            >
              Lab tests that patients book in the app appear here.
            </LabEmpty>
          )}
        </LabSection>
      )}
      {approvingHome ? (
        <ApproveLabRequestDialog
          key={approvingHome.id}
          request={approvingHome}
          onClose={() => setApprovingHome(null)}
        />
      ) : null}
    </div>
  );
}

export default function LabRequestsPage() {
  const role = useAuthStore((s) => s.currentDoctor?.role);
  const canSeeQueue = canWorkStationRole(role, LAB_ROLE);
  const [view, setView] = useState("requests");
  const panelId = useId();
  return (
    <div className="gf lab-room brpt blist labreq">
      <StationBar
        icon={<Ico as={FlaskConical} size={16} />}
        title="Lab requests"
        sub="Lab tests booked by patients in the app"
        showStations={false}
        tools={
          view === "requests" ? (
            <button type="button" className="station-bar-btn" onClick={refreshLabAppRequests}>
              <Ico as={RefreshCw} /> Refresh
            </button>
          ) : null
        }
      />
      <div className="scroll">
        <div className="inner">
          {canSeeQueue ? (
            <>
              <LabViewTabs
                tabs={VIEWS}
                view={view}
                onView={setView}
                label="Lab requests view"
                panelId={panelId}
              />
              <div
                id={panelId}
                role="tabpanel"
                aria-label={VIEWS.find((v) => v.key === view).label}
              >
                {view === "requests" ? <Approvals /> : <LiveQueue />}
              </div>
            </>
          ) : (
            <Approvals />
          )}
        </div>
      </div>
    </div>
  );
}

import { Activity, BellRing, CircleAlert } from "lucide-react";
import Ico from "../giniflow/Ico";
import TimeStamp from "../medicineRequests/TimeStamp";
import HomePanel from "./HomePanel";

const SHOWN = 10;
const ICONS = { symptom: CircleAlert, vital: Activity };

function AlertRow({ alert }) {
  const unread = alert.status === "unread";
  return (
    <li className={`hm-row${unread ? " is-unread" : ""}`}>
      <span className="mreq-avatar" data-tone="amber">
        <Ico as={ICONS[alert.alert_type] || BellRing} size={16} />
      </span>
      <span className="hm-row__text">
        <span className="hm-row__name">
          {alert.title || alert.alert_type || "Alert"}
          {unread ? <span className="hm-new">New</span> : null}
        </span>
        <span className="hm-row__detail">{alert.message || ""}</span>
      </span>
      <TimeStamp at={alert.created_at} />
    </li>
  );
}

export default function AlertsPanel({ alerts, loading }) {
  return (
    <HomePanel
      icon={BellRing}
      tone={alerts.length ? "amber" : "brand"}
      title="Patient alerts"
      count={alerts.length}
      loading={loading}
      isEmpty={alerts.length === 0}
      empty={{
        title: "No patient alerts",
        hint: "Alerts from the MyHealth Genie app appear here.",
      }}
      footer={alerts.length > SHOWN ? `Showing the latest ${SHOWN} of ${alerts.length}` : null}
    >
      {alerts.slice(0, SHOWN).map((alert) => (
        <AlertRow key={alert.id} alert={alert} />
      ))}
    </HomePanel>
  );
}

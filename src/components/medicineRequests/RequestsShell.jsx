import { RefreshCw } from "lucide-react";
import Ico from "../giniflow/Ico";
import StationBar from "../giniflow/StationBar";
import "../../styles/giniflow-station.css";
import "../giniflow/lab/labRoom.css";
import "../billing/reportView/reports.css";
import "./medicineRequests.css";

export default function RequestsShell({
  icon,
  title,
  info,
  failed = false,
  tools,
  onRefresh,
  refreshing = false,
  loading = false,
  banner,
  fill = false,
  children,
}) {
  return (
    <div className="gf lab-room brpt mreq">
      <StationBar
        icon={<Ico as={icon} size={16} />}
        title={title}
        info={info}
        failed={failed}
        showStations={false}
        tools={
          <>
            {tools}
            {onRefresh ? (
              <button
                type="button"
                className="station-bar-btn"
                onClick={onRefresh}
                disabled={refreshing}
              >
                <Ico as={RefreshCw} /> {refreshing ? "Refreshing…" : "Refresh"}
              </button>
            ) : null}
          </>
        }
      />
      {banner}
      <div className={`scroll${fill ? " scroll--fill" : ""}${loading ? " scroll--loading" : ""}`}>
        <div className={`inner${fill ? " inner--full" : ""}`}>{children}</div>
      </div>
    </div>
  );
}

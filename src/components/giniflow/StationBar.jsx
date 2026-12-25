import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import Ico from "./Ico";
import LiveBadge from "./LiveBadge";
import InfoTip from "../ui/InfoTip";
import "./StationBar.css";

export default function StationBar({
  icon,
  title,
  sub,
  info,
  failed = false,
  stale = false,
  tools,
  showStations = true,
  children,
}) {
  return (
    <header className="station-bar">
      <div className="station-bar-id">
        <span className="station-bar-icon">{icon}</span>
        <div className="station-bar-text">
          <h1 className="station-bar-title">{title}</h1>
          {info && <InfoTip label="this page">{info}</InfoTip>}
          {sub && <p className="station-bar-sub">{sub}</p>}
        </div>
      </div>
      <div className="station-bar-tools">
        {tools}
        <LiveBadge failed={failed} stale={stale} className="station-bar-live" />
        {children}
        {showStations && (
          <Link className="station-bar-btn" to="/giniflow/stations">
            <Ico as={ArrowLeft} /> Stations
          </Link>
        )}
      </div>
    </header>
  );
}

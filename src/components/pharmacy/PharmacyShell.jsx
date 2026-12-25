import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import Ico from "../giniflow/Ico";
import StationBar from "../giniflow/StationBar";
import "../../styles/flow.css";
import "../../styles/giniflow-station.css";
import "../giniflow/lab/labRoom.css";
import "../billing/reportView/reports.css";
import "../../pages/flow/FlowSettings.css";
import "../../pages/billing/billing.css";
import "../../pages/billing/billingUi.css";
import "../../pages/pharmacy/pharmacyStock.css";
import "../../pages/pharmacy/pharmacyVendors.css";
import "../../pages/pharmacy/pharmacyBills.css";
import "../../pages/pharmacy/pharmacyNeeded.css";
import "../../pages/pharmacy/pharmacyRx.css";
import "./pharmacyTheme.css";

export default function PharmacyShell({
  icon,
  title,
  sub,
  info,
  actions,
  back,
  failed = false,
  fill = false,
  className = "",
  children,
}) {
  return (
    <div className="gf lab-room brpt phx">
      <StationBar
        icon={<Ico as={icon} size={16} />}
        title={title}
        sub={sub}
        info={info}
        failed={failed}
        showStations={false}
        tools={actions}
      >
        {back ? (
          <Link className="station-bar-btn" to={back.to}>
            <Ico as={ArrowLeft} /> {back.label}
          </Link>
        ) : null}
      </StationBar>
      <div className={`scroll${fill ? " scroll--fill" : ""}`}>
        <div className={`inner phx-inner${fill ? " inner--full" : ""}`}>
          <div className={`flow-root fset bill-ui phs phb ${className}`.trim()}>{children}</div>
        </div>
      </div>
    </div>
  );
}

import TokenQueue from "../../components/giniflow/TokenQueue";
import { Link } from "react-router-dom";
import { Ticket, Workflow } from "lucide-react";
import Ico from "../../components/giniflow/Ico";
import StationBar from "../../components/giniflow/StationBar";
import { useGiniflowLive } from "../../queries/hooks/useGiniflowLive";
import "../../styles/giniflow-station.css";
import "./TokenQueuePage.css";

export default function TokenQueuePage() {
  const live = useGiniflowLive();
  return (
    <div className="gf tq-room">
      <StationBar
        icon={<Ico as={Ticket} size={16} />}
        title="Tokens"
        live={live}
        showStations={false}
      >
        <Link className="station-bar-btn" to="/giniflow/manager">
          <Ico as={Workflow} /> Flow board
        </Link>
      </StationBar>
      <main className="tq-page">
        <header>
          <h1 className="tq-page__title">Chief Endocrinologist tokens</h1>
          <p className="tq-page__sub">
            Give each patient a token number. The Chief Endocrinologist column and station follow
            this order.
          </p>
        </header>
        <TokenQueue />
      </main>
    </div>
  );
}

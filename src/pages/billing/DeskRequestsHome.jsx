import { Navigate } from "react-router-dom";
import { Inbox } from "lucide-react";
import DeskRequestsInbox from "../../components/billing/DeskRequestsInbox";
import Ico from "../../components/giniflow/Ico";
import StationBar from "../../components/giniflow/StationBar";
import { useApprovalAccess, useApprovalsWaiting } from "../../queries/hooks/useApprovals";
import "../../styles/giniflow-station.css";
import "../../components/giniflow/lab/labRoom.css";

export default function DeskRequestsHome() {
  const access = useApprovalAccess();
  const { failed } = useApprovalsWaiting();
  if (!access.any) return <Navigate to="/" replace />;
  return (
    <main className="gf lab-room">
      <StationBar
        icon={<Ico as={Inbox} size={16} />}
        title="Desk requests"
        sub="Approve or reject what the desk, the lab and patients in the app ask for"
        failed={failed}
        showStations={false}
      />
      <div className="scroll">
        <div className="inner">
          <DeskRequestsInbox />
        </div>
      </div>
    </main>
  );
}

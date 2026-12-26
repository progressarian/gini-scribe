import { Pill } from "lucide-react";
import { Link } from "react-router-dom";
import RefillRequestRow from "../medicineRequests/RefillRequestRow";
import { patientName } from "../medicineRequests/requestText";
import HomePanel from "./HomePanel";

export default function RefillsPanel({ requests, loading, onDecide }) {
  return (
    <HomePanel
      icon={Pill}
      tone={requests.length ? "amber" : "brand"}
      title="Medicine refill requests"
      count={requests.length}
      loading={loading}
      isEmpty={requests.length === 0}
      empty={{
        title: "No pending refill requests",
        hint: "Refills that patients ask for in the app appear here.",
      }}
      action={
        <Link className="lab-stage__action" to="/refills">
          View all
        </Link>
      }
    >
      {requests.map((request) => (
        <li key={request.id} className="hm-refill">
          <p className="hm-row__name">
            {patientName(request)}
            {request.patient_file_no ? <small>File {request.patient_file_no}</small> : null}
          </p>
          <ul className="mreq-rows">
            <RefillRequestRow request={request} onDecide={onDecide} />
          </ul>
        </li>
      ))}
    </HomePanel>
  );
}

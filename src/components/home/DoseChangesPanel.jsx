import { ArrowRight, ClipboardList } from "lucide-react";
import { Link } from "react-router-dom";
import Ico from "../giniflow/Ico";
import TimeStamp from "../medicineRequests/TimeStamp";
import { patientName } from "../medicineRequests/requestText";
import HomePanel from "./HomePanel";

const SHOWN = 5;
const PAGE = "/dose-change-requests";

function DoseRow({ request }) {
  return (
    <li>
      <Link className="hm-row" to={PAGE}>
        <span className="hm-row__text">
          <span className="hm-row__name">{patientName(request)}</span>
          <span className="hm-dose">
            {request.medication_name}: {request.current_dose}
            <Ico as={ArrowRight} size={12} />
            <span className="lab-sr">to</span>
            <strong>
              {request.requested_dose}
              {request.dose_unit ? ` ${request.dose_unit}` : ""}
            </strong>
          </span>
          {request.patient_reason ? (
            <span className="hm-row__detail">“{request.patient_reason}”</span>
          ) : null}
        </span>
        <TimeStamp at={request.requested_at} />
      </Link>
    </li>
  );
}

export default function DoseChangesPanel({ requests, loading }) {
  return (
    <HomePanel
      icon={ClipboardList}
      tone={requests.length ? "amber" : "brand"}
      title="Dose change requests"
      count={requests.length}
      loading={loading}
      isEmpty={requests.length === 0}
      empty={{
        title: "No pending dose-change requests",
        hint: "Dose changes that patients ask for in the app appear here.",
      }}
      action={
        <Link className="lab-stage__action" to={PAGE}>
          View all
        </Link>
      }
      footer={requests.length > SHOWN ? `Showing ${SHOWN} of ${requests.length}` : null}
    >
      {requests.slice(0, SHOWN).map((request) => (
        <DoseRow key={request.id} request={request} />
      ))}
    </HomePanel>
  );
}

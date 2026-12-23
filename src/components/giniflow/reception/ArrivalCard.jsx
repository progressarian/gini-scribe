import { Bell, FlaskConical } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import Ico from "../Ico";
import RecentConsultChip from "../RecentConsultChip";
import { HomeSampleLine } from "../HomeSampleDialog";
import IdPendingBadge from "../../patient/IdPendingBadge.jsx";
import ConsentPendingBadge from "../../patient/ConsentPendingBadge.jsx";
import { avatarColour, initials } from "../lab/labDisplay";

const ageSex = (arrival) => `${arrival.age ?? "—"}${(arrival.sex || "")[0] || ""}`;

export const arrivalIdentity = (arrival) =>
  [
    ageSex(arrival),
    arrival.fileNo || "no file no",
    arrival.refNo && `Ref ${arrival.refNo}`,
    arrival.phone,
  ]
    .filter(Boolean)
    .join(" · ");

export function LateChip({ minutesLate }) {
  if (minutesLate === null || minutesLate === undefined) return null;
  if (minutesLate < 0) return <span className="ar-late">in {Math.abs(minutesLate)}m</span>;
  const tone = minutesLate >= 30 ? " ar-late-r" : minutesLate >= 10 ? " ar-late-a" : "";
  return <span className={`ar-late${tone}`}>{minutesLate}m past slot</span>;
}

export default function ArrivalCard({
  arrival,
  status,
  note,
  warning,
  showLabOnly = false,
  children,
}) {
  const queryClient = useQueryClient();
  return (
    <li className="ar-row rec-pt">
      <span className="ar-slot rec-pt__slot">{arrival.slot || "—"}</span>
      <span
        className="pc-av"
        style={{ background: avatarColour(arrival.patientId) }}
        aria-hidden="true"
      >
        {initials(arrival.name)}
      </span>
      <div className="rec-pt__body">
        <div className="rec-pt__top">
          <div className="ar-who">
            <div className="ar-name">
              {arrival.name}
              <RecentConsultChip recent={arrival.recentConsult} />
              {arrival.priority !== "normal" && (
                <span className="badge b-red">{arrival.priority}</span>
              )}
              {showLabOnly && arrival.samplesOnly && (
                <span className="badge b-tl">
                  <Ico as={FlaskConical} size={12} /> Lab only
                </span>
              )}
              {arrival.awaitsAppointment && (
                <span className="badge b-amb">
                  <Ico as={Bell} size={12} /> Mark arrived for appointment
                </span>
              )}
              {arrival.consentPending && (
                <ConsentPendingBadge
                  patientId={arrival.patientId}
                  name={arrival.name}
                  fileNo={arrival.fileNo}
                />
              )}
              {arrival.idPending && (
                <IdPendingBadge
                  patientId={arrival.patientId}
                  name={arrival.name}
                  fileNo={arrival.fileNo}
                  onSaved={() =>
                    queryClient.invalidateQueries({
                      queryKey: ["giniflow", "reception", "arrivals"],
                    })
                  }
                />
              )}
            </div>
            <div className="ar-meta">{arrivalIdentity(arrival)}</div>
            {arrival.homeCollection && <HomeSampleLine record={arrival.homeRecord} />}
            {note && <div className="ar-note">{note}</div>}
            {warning && (
              <div className="ar-dup" role="alert">
                {warning}
              </div>
            )}
          </div>
          {status && <div className="rec-pt__side">{status}</div>}
        </div>
        <div className="ar-acts rec-pt__acts">{children}</div>
      </div>
    </li>
  );
}

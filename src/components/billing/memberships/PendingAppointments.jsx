import { APPOINTMENT_STATUS_LABELS } from "../../../../shared/billingVocab";
import { fmtDate } from "../../../utils/helpers";
import { doctorLabel } from "../../../../shared/labOnly.js";

function Appointment({ appt }) {
  return (
    <>
      <span className="blist-strong">
        {[fmtDate(appt.date), appt.time].filter(Boolean).join(", ")}
      </span>
      <div className="blist-sub">
        {[
          doctorLabel(appt.doctor),
          appt.visit_type,
          APPOINTMENT_STATUS_LABELS[appt.status] ?? appt.status,
        ]
          .filter(Boolean)
          .join(" · ")}
      </div>
    </>
  );
}

export default function PendingAppointments({ appointments }) {
  if (!appointments.length) return <span className="mreg-none">None booked</span>;
  const [next, ...rest] = appointments;
  return (
    <>
      <Appointment appt={next} />
      {rest.length ? (
        <details className="mreg-more">
          <summary>{rest.length} more</summary>
          <ul className="mreg-appts">
            {rest.map((appt) => (
              <li key={appt.id}>
                <Appointment appt={appt} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { initialOf } from "../chat/chatText";
import Ico from "../giniflow/Ico";
import LabSection from "../giniflow/lab/LabSection";
import { patientName } from "./requestText";

export default function PatientGroup({ group, action, pastLabel, renderRow }) {
  const { current, past } = group;
  const [open, setOpen] = useState(true);
  const [pastToggled, setPastToggled] = useState(null);
  const pastOpen = pastToggled ?? current.length === 0;
  const details = [
    group.patient_file_no && `File ${group.patient_file_no}`,
    group.patient_phone,
    `ID #${group.patient_id}`,
  ];
  return (
    <LabSection
      className="mreq-patient"
      tone={current.length ? "amber" : "muted"}
      iconNode={initialOf(group.patient_name)}
      title={
        <>
          <span className="mreq-patient__name">{patientName(group)}</span>
          <span className="mreq-patient__meta">{details.filter(Boolean).join(" · ")}</span>
        </>
      }
      count={current.length ? `${current.length} open` : `${past.length} past`}
      open={open}
      onToggle={() => setOpen(!open)}
      action={action}
    >
      {current.length ? <ul className="mreq-rows">{current.map(renderRow)}</ul> : null}
      {past.length ? (
        <>
          <button
            type="button"
            className="mreq-past"
            aria-expanded={pastOpen}
            onClick={() => setPastToggled(!pastOpen)}
          >
            <span className={`lab-stage__chev${pastOpen ? " open" : ""}`}>
              <Ico as={ChevronRight} size={14} />
            </span>
            {pastLabel} ({past.length})
          </button>
          {pastOpen ? <ul className="mreq-rows mreq-rows--past">{past.map(renderRow)}</ul> : null}
        </>
      ) : null}
    </LabSection>
  );
}

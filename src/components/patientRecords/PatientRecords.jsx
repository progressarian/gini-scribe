import { useId, useState } from "react";
import { Files, FlaskConical, Pill, Receipt } from "lucide-react";
import Ico from "../giniflow/Ico";
import { canSeePatientBills } from "../../../shared/permissions";
import useAuthStore from "../../stores/authStore";
import { usePatientHistory } from "../../queries/hooks/usePatientHistory";
import BillsTab from "./BillsTab";
import MoneySummary from "./MoneySummary";
import LabReportsTab from "./LabReportsTab";
import OtherReportsTab from "./OtherReportsTab";
import PrescriptionsTab from "./PrescriptionsTab";
import "./PatientRecords.css";

const SECTIONS = [
  { key: "bills", label: "Bills", icon: Receipt, Tab: BillsTab },
  { key: "prescriptions", label: "Prescriptions", icon: Pill, Tab: PrescriptionsTab },
  { key: "lab-reports", label: "Lab reports", icon: FlaskConical, Tab: LabReportsTab },
  { key: "other-reports", label: "Other reports", icon: Files, Tab: OtherReportsTab },
];

export default function PatientRecords({ patientId, head, inPanel = false }) {
  const id = useId();
  const seesBills = useAuthStore((s) => canSeePatientBills(s.currentDoctor));
  const sections = seesBills ? SECTIONS : SECTIONS.filter((section) => section.key !== "bills");
  const [current, setCurrent] = useState(sections[0].key);
  const { data } = usePatientHistory(patientId);
  const { Tab } = sections.find((section) => section.key === current);
  const list = <Tab key={current} patientId={patientId} />;
  return (
    <>
      <div className={inPanel ? "pr-top" : "pr-top pr-top--card"}>
        {head}
        {data?.money && <MoneySummary patientId={patientId} money={data.money} />}
        <div className="st-tabs rec-tabs lab-tabs" role="group" aria-label="Record type">
          {sections.map(({ key, label, icon }) => (
            <button
              key={key}
              type="button"
              className={`st-tab${current === key ? " on" : ""}`}
              aria-pressed={current === key}
              aria-controls={id}
              onClick={() => setCurrent(key)}
            >
              <Ico as={icon} size={15} /> {label}
              {data && <span className="st-tab-n">{data.counts[key]}</span>}
            </button>
          ))}
        </div>
      </div>
      <div id={id} className={inPanel ? "dp-scroll" : undefined}>
        {inPanel ? <div className="dp-inner">{list}</div> : list}
      </div>
    </>
  );
}

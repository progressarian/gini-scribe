import InfoTip from "../ui/InfoTip";
import LabSection from "../giniflow/lab/LabSection";
import RequestToolbar from "./RequestToolbar";
import "../giniflow/lab/labRoom.css";
import "../../pages/DoctorManagementPage.css";
import "./DateChangeRequests.css";

export default function AppRequestPanel({
  icon,
  title,
  tip,
  list,
  tableLabel,
  head,
  toolbar,
  dialogs,
  children,
}) {
  return (
    <div className="docmgmt docmgmt-embedded dcr">
      <LabSection
        icon={icon}
        title={title}
        count={list.data ? (list.data.items?.length ?? 0) : "–"}
        action={tip ? <InfoTip label={title}>{tip}</InfoTip> : undefined}
        className="dcr-card"
      >
        <RequestToolbar {...toolbar} />
        <div className="docmgmt-panel">
          <table className="docmgmt-list dcr-cards" aria-label={tableLabel}>
            <thead>
              <tr>{head}</tr>
            </thead>
            <tbody>{children}</tbody>
          </table>
        </div>
      </LabSection>
      {dialogs}
    </div>
  );
}

import SectionedSettings from "../../components/settings/SectionedSettings";
import PrivacyRequests from "./PrivacyRequests";
import RecordAccess from "./RecordAccess";
import "../../styles/flow.css";
import "../flow/FlowSettings.css";
import "./PrivacySettings.css";

const GROUPS = [
  {
    title: "Privacy",
    sections: [
      { key: "requests", label: "Patient requests", render: PrivacyRequests },
      { key: "record-access", label: "Record access", render: RecordAccess },
    ],
  },
];

export default function PrivacySettingsPage() {
  return (
    <SectionedSettings
      groups={GROUPS}
      basePath="/settings/privacy"
      label="Privacy settings"
      className="flow-root fset"
    />
  );
}

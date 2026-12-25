import { FlaskConical } from "lucide-react";
import RoleInboxPage from "./RoleInboxPage.jsx";

export default function LabInboxPage() {
  return (
    <RoleInboxPage
      role="lab"
      title="Lab inbox"
      icon={FlaskConical}
      senderLabel="Gini Lab"
      defaultSenderName="Gini Lab"
    />
  );
}

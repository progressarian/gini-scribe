import { ConciergeBell } from "lucide-react";
import RoleInboxPage from "./RoleInboxPage.jsx";

export default function ReceptionInboxPage() {
  return (
    <RoleInboxPage
      role="reception"
      title="Reception inbox"
      icon={ConciergeBell}
      senderLabel="Gini Reception"
      defaultSenderName="Gini Reception"
    />
  );
}

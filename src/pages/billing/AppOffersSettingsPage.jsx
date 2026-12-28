import { CAPABILITIES, hasCapability } from "../../../shared/permissions";
import AutomaticNotificationsCard from "../../components/appNotifications/AutomaticNotificationsCard";
import CategoriesCard from "../../components/appNotifications/CategoriesCard";
import MessageHistoryCard from "../../components/appNotifications/MessageHistoryCard";
import SendMessageCard from "../../components/appNotifications/SendMessageCard";
import AppLabPackagesCard from "../../components/billing/AppLabPackagesCard";
import AppOffersCard from "../../components/billing/AppOffersCard";
import AppServiceOptionsCard, {
  APP_SERVICES,
} from "../../components/billing/AppServiceOptionsCard";
import SectionedSettings from "../../components/settings/SectionedSettings";
import useAuthStore from "../../stores/authStore";
import "../../styles/flow.css";
import "../flow/FlowSettings.css";
import "./billing.css";
import "./billingUi.css";
import "./discounts.css";
import "./appOffers.css";
import "../../components/appNotifications/appNotifications.css";

export const APP_SETTINGS_GROUPS = [
  {
    title: "Offers",
    sections: [{ key: "offers", label: "Booking offers", render: () => <AppOffersCard /> }],
  },
  {
    title: "Booking services",
    sections: [
      { key: "lab-packages", label: "Test packages", render: () => <AppLabPackagesCard /> },
      ...Object.values(APP_SERVICES).map((service) => ({
        key: service.id,
        label: service.label,
        render: () => <AppServiceOptionsCard serviceId={service.id} />,
      })),
    ],
  },
  {
    title: "Notifications",
    capability: CAPABILITIES.APP_NOTIFICATIONS_MANAGE,
    sections: [
      { key: "notify-send", label: "Send a message", render: () => <SendMessageCard /> },
      { key: "notify-history", label: "Message history", render: () => <MessageHistoryCard /> },
      {
        key: "notify-automatic",
        label: "Automatic notifications",
        render: () => <AutomaticNotificationsCard />,
      },
      {
        key: "notify-categories",
        label: "Notification categories",
        render: () => <CategoriesCard />,
      },
    ],
  },
];

export default function AppOffersSettingsPage() {
  const doctor = useAuthStore((s) => s.currentDoctor);
  const groups = APP_SETTINGS_GROUPS.filter(
    (group) => !group.capability || hasCapability(doctor, group.capability),
  );
  return (
    <SectionedSettings
      groups={groups}
      basePath="/settings/app"
      label="Patient app settings"
      className="flow-root fset bill-ui disc-page app-offers"
    />
  );
}

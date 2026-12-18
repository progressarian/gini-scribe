import AppOffersCard from "../../components/billing/AppOffersCard";
import AppServiceOptionsCard, {
  APP_SERVICES,
} from "../../components/billing/AppServiceOptionsCard";
import SectionedSettings from "../../components/settings/SectionedSettings";
import "../../styles/flow.css";
import "../flow/FlowSettings.css";
import "./billing.css";
import "./billingUi.css";
import "./discounts.css";
import "./appOffers.css";

export const APP_SETTINGS_GROUPS = [
  {
    title: "Offers",
    sections: [{ key: "offers", label: "Booking offers", render: () => <AppOffersCard /> }],
  },
  {
    title: "Booking services",
    sections: Object.values(APP_SERVICES).map((service) => ({
      key: service.id,
      label: service.label,
      render: () => <AppServiceOptionsCard serviceId={service.id} />,
    })),
  },
];

export default function AppOffersSettingsPage() {
  return (
    <SectionedSettings
      groups={APP_SETTINGS_GROUPS}
      basePath="/settings/app-offers"
      label="Patient app settings"
      className="flow-root fset bill-ui disc-page app-offers"
    />
  );
}

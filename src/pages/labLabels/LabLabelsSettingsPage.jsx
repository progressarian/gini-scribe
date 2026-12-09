import { useLabelSettings } from "../../queries/hooks/useLabLabels";
import LabelSettingsCard from "../../components/labLabels/LabelSettingsCard";
import SampleTypesCard from "../../components/labLabels/SampleTypesCard";
import ReportSampleTypesCard from "../../components/labLabels/ReportSampleTypesCard";
import "../../styles/flow.css";
import "../flow/FlowSettings.css";
import "../billing/billing.css";
import "../billing/billingUi.css";
import "../billing/discounts.css";
import "./LabLabelsSettingsPage.css";

export default function LabLabelsSettingsPage() {
  const { data: settings, isLoading, isError, refetch } = useLabelSettings();
  return (
    <div className="flow-root fset bill-ui lbl-settings-page">
      {isError ? (
        <div className="flow-card fset__cardsub" role="alert">
          Could not load the label settings.{" "}
          <button
            type="button"
            className="flow-btn flow-btn-ghost flow-btn-mini"
            onClick={() => refetch()}
          >
            Try again
          </button>
        </div>
      ) : isLoading || !settings ? (
        <div className="flow-card fset__cardsub">Loading…</div>
      ) : (
        <div className="lbl-settings">
          <LabelSettingsCard settings={settings} />
          <SampleTypesCard />
          <ReportSampleTypesCard />
        </div>
      )}
    </div>
  );
}

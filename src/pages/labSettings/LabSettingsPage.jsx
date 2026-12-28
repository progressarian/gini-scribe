import LoadingRows from "../../components/giniflow/LoadingRows";
import { useLabelSettings } from "../../queries/hooks/useLabLabels";
import LabelSettingsCard from "../../components/labLabels/LabelSettingsCard";
import SampleTypesCard from "../../components/labLabels/SampleTypesCard";
import ReportSampleTypesCard from "../../components/labLabels/ReportSampleTypesCard";
import TestSampleTypesCard from "../../components/labLabels/TestSampleTypesCard";
import AnalyzersCard from "../../components/labAnalyzers/AnalyzersCard";
import BridgesCard from "../../components/labAnalyzers/BridgesCard";
import ModelsCard from "../../components/labAnalyzers/ModelsCard";
import AnalyzerCodesCard from "../../components/labAnalyzers/AnalyzerCodesCard";
import TestMachinesCard from "../../components/labAnalyzers/TestMachinesCard";
import LabReportLayoutCard from "../../components/labReportLayout/LabReportLayoutCard";
import PrintDefaultsCard from "../../components/labSettings/PrintDefaultsCard";
import ReportResultsCard from "../../components/labSettings/ReportResultsCard";
import MachineOrderCard from "../../components/labSettings/MachineOrderCard";
import CoverageCard from "../../components/labAnalyzers/CoverageCard";
import AnalyzerSetupFrame from "../labAnalyzers/AnalyzerSetupFrame";
import SectionedSettings from "../../components/settings/SectionedSettings";
import "../../styles/flow.css";
import "../flow/FlowSettings.css";
import "../billing/billing.css";
import "../billing/billingUi.css";
import "../billing/discounts.css";

function LabelSetup({ children }) {
  const { data: settings, isLoading, isError, refetch } = useLabelSettings();
  if (isError) {
    return (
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
    );
  }
  if (isLoading || !settings)
    return (
      <div className="flow-card">
        <LoadingRows label="Loading the lab settings…" type="lines" rows={6} />
      </div>
    );
  return children(settings);
}

const analyzerSection = (render) => () => <AnalyzerSetupFrame>{render}</AnalyzerSetupFrame>;

export const LAB_SETTINGS_GROUPS = [
  {
    title: "Sample labels",
    sections: [
      {
        key: "labels",
        label: "Label layout",
        render: () => (
          <LabelSetup>{(settings) => <LabelSettingsCard settings={settings} />}</LabelSetup>
        ),
      },
      { key: "sample-types", label: "Sample types", render: () => <SampleTypesCard /> },
      {
        key: "report-sample-types",
        label: "Reports → sample type",
        render: () => <ReportSampleTypesCard />,
      },
      {
        key: "test-sample-types",
        label: "Tests → sample type",
        render: () => <TestSampleTypesCard />,
      },
    ],
  },
  {
    title: "Lab report",
    sections: [
      { key: "report-layout", label: "Report layout", render: () => <LabReportLayoutCard /> },
      { key: "report-results", label: "Results on report", render: () => <ReportResultsCard /> },
      { key: "print-options", label: "Print options", render: () => <PrintDefaultsCard /> },
      { key: "machine-order", label: "Machine order", render: () => <MachineOrderCard /> },
    ],
  },
  {
    title: "Analyzers",
    sections: [
      {
        key: "analyzers",
        label: "Analyzers",
        render: analyzerSection(({ analyzers, bridges, models }) => (
          <AnalyzersCard analyzers={analyzers} bridges={bridges} models={models} />
        )),
      },
      { key: "test-machines", label: "Tests → machine", render: () => <TestMachinesCard /> },
      {
        key: "bridges",
        label: "Bridges (lab PCs)",
        render: analyzerSection(({ bridges }) => <BridgesCard bridges={bridges} />),
      },
      {
        key: "models",
        label: "Analyzer models",
        render: analyzerSection(({ models, drivers }) => (
          <ModelsCard models={models} drivers={drivers} />
        )),
      },
    ],
  },
  {
    title: "Analyzer codes",
    sections: [
      {
        key: "codes",
        label: "Codes & ignored codes",
        render: analyzerSection(({ models }) => <AnalyzerCodesCard models={models} />),
      },
      { key: "coverage", label: "Code coverage", render: () => <CoverageCard /> },
    ],
  },
];

export default function LabSettingsPage() {
  return (
    <SectionedSettings
      groups={LAB_SETTINGS_GROUPS}
      basePath="/settings/lab"
      label="Lab settings"
      className="flow-root fset bill-ui"
    />
  );
}

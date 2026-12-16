import { Navigate, NavLink, useParams } from "react-router-dom";
import { useLabelSettings } from "../../queries/hooks/useLabLabels";
import LabelSettingsCard from "../../components/labLabels/LabelSettingsCard";
import SampleTypesCard from "../../components/labLabels/SampleTypesCard";
import ReportSampleTypesCard from "../../components/labLabels/ReportSampleTypesCard";
import TestSampleTypesCard from "../../components/labLabels/TestSampleTypesCard";
import AnalyzersCard from "../../components/labAnalyzers/AnalyzersCard";
import BridgesCard from "../../components/labAnalyzers/BridgesCard";
import ModelsCard from "../../components/labAnalyzers/ModelsCard";
import AnalyzerCodesCard from "../../components/labAnalyzers/AnalyzerCodesCard";
import CoverageCard from "../../components/labAnalyzers/CoverageCard";
import AnalyzerSetupFrame from "../labAnalyzers/AnalyzerSetupFrame";
import "../../styles/flow.css";
import "../flow/FlowSettings.css";
import "../billing/billing.css";
import "../billing/billingUi.css";
import "../billing/discounts.css";
import "./LabSettingsPage.css";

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
  if (isLoading || !settings) return <div className="flow-card fset__cardsub">Loading…</div>;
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
    title: "Analyzers",
    sections: [
      {
        key: "analyzers",
        label: "Analyzers",
        render: analyzerSection(({ analyzers, bridges, models }) => (
          <AnalyzersCard analyzers={analyzers} bridges={bridges} models={models} />
        )),
      },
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

const SECTIONS = LAB_SETTINGS_GROUPS.flatMap((group) => group.sections);

export default function LabSettingsPage() {
  const { section } = useParams();
  const current = SECTIONS.find((s) => s.key === section);
  if (!current) return <Navigate to={`/settings/lab/${SECTIONS[0].key}`} replace />;
  const Section = current.render;
  return (
    <div className="flow-root fset bill-ui labset">
      <nav className="labset__side" aria-label="Lab settings">
        {LAB_SETTINGS_GROUPS.map((group) => (
          <div key={group.title} className="labset__group">
            <div className="labset__grouptitle">{group.title}</div>
            {group.sections.map((s) => (
              <NavLink
                key={s.key}
                to={`/settings/lab/${s.key}`}
                className={({ isActive }) => `labset__link${isActive ? " labset__link--on" : ""}`}
              >
                {s.label}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <section className="labset__main" aria-label={current.label}>
        <Section key={current.key} />
      </section>
    </div>
  );
}

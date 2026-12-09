import AnalyzerSetupFrame from "./AnalyzerSetupFrame";
import BridgesCard from "../../components/labAnalyzers/BridgesCard";
import AnalyzersCard from "../../components/labAnalyzers/AnalyzersCard";
import ModelsCard from "../../components/labAnalyzers/ModelsCard";

export default function LabAnalyzersSettingsPage() {
  return (
    <AnalyzerSetupFrame>
      {({ bridges, analyzers, models, drivers }) => (
        <>
          <AnalyzersCard analyzers={analyzers} bridges={bridges} models={models} />
          <BridgesCard bridges={bridges} />
          <ModelsCard models={models} drivers={drivers} />
        </>
      )}
    </AnalyzerSetupFrame>
  );
}

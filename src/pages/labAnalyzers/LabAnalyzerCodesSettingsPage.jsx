import AnalyzerSetupFrame from "./AnalyzerSetupFrame";
import AnalyzerCodesCard from "../../components/labAnalyzers/AnalyzerCodesCard";
import CoverageCard from "../../components/labAnalyzers/CoverageCard";

export default function LabAnalyzerCodesSettingsPage() {
  return (
    <AnalyzerSetupFrame>
      {({ models }) => (
        <>
          <AnalyzerCodesCard models={models} />
          <CoverageCard />
        </>
      )}
    </AnalyzerSetupFrame>
  );
}

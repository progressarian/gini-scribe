import LoadingRows from "../../components/giniflow/LoadingRows";
import { useAnalyzerSetup } from "../../queries/hooks/useLabAnalyzers";
import "../../styles/flow.css";
import "../flow/FlowSettings.css";
import "../billing/billing.css";
import "../billing/billingUi.css";
import "../billing/discounts.css";

export default function AnalyzerSetupFrame({ children }) {
  const { data, isLoading, isError, refetch } = useAnalyzerSetup();
  return (
    <div className="flow-root fset bill-ui lan-page">
      {isError ? (
        <div className="flow-card fset__cardsub" role="alert">
          Could not load the analyzer setup.{" "}
          <button
            type="button"
            className="flow-btn flow-btn-ghost flow-btn-mini"
            onClick={() => refetch()}
          >
            Try again
          </button>
        </div>
      ) : isLoading || !data ? (
        <div className="flow-card">
          <LoadingRows label="Loading the machines…" type="table" rows={6} />
        </div>
      ) : (
        <div className="lan-stack">{children(data)}</div>
      )}
    </div>
  );
}

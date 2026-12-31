import { errorText } from "../../../lib/errorText";
import { TriangleAlert } from "lucide-react";
import { LabEmpty } from "../../giniflow/lab/LabSection";

export default function LoadFailed({ title, error, onRetry }) {
  return (
    <div role="alert">
      <LabEmpty
        icon={TriangleAlert}
        title={title}
        action={{ label: "Try again", onClick: () => onRetry() }}
      >
        {errorText(error)}
      </LabEmpty>
    </div>
  );
}

import { TriangleAlert } from "lucide-react";
import { LabEmpty } from "../../giniflow/lab/LabSection";
import { errorOf } from "../format";

export default function LoadFailed({ title, error, onRetry }) {
  return (
    <div role="alert">
      <LabEmpty
        icon={TriangleAlert}
        title={title}
        action={{ label: "Try again", onClick: () => onRetry() }}
      >
        {errorOf(error, "Please try again. If the problem continues, contact an administrator.")}
      </LabEmpty>
    </div>
  );
}

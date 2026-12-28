import { ExternalLink } from "lucide-react";
import { Link } from "react-router-dom";
import Ico from "../Ico";

export default function ReportSetupBar({ catalogId, name, linked, asFile }) {
  return (
    <p className="lr-setup">
      {linked || asFile ? null : (
        <span>
          No result report is linked, so these rows come from past reports. Link a report, then
          reload this page.
        </span>
      )}
      <Link
        to={`/settings/tests/${catalogId}`}
        target="_blank"
        rel="noopener"
        className="lr-setup__open"
        aria-label={`Open and update ${name} (new tab)`}
      >
        Open and update <Ico as={ExternalLink} size={12} />
      </Link>
    </p>
  );
}

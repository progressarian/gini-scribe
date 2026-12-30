import { Printer } from "lucide-react";
import useAuthStore from "../../../stores/authStore";
import { CAPABILITIES as CAP, hasCapability } from "../../../../shared/permissions";
import { useVisitReports, visitReportHref } from "../../../queries/hooks/useGiniflowBoard";
import { PdfButton } from "../../billing/counter/PdfViewer";
import { clock, reportTitle } from "../lab/labDisplay";
import { Ico } from "../flowIcons.jsx";
import "./VisitReports.css";

const sourceLabel = (report) => {
  if (report.partial) return "Approved values only, not signed";
  return report.orderId ? "Signed lab report" : "Uploaded report file";
};

export default function VisitReports({ visitId, patient }) {
  const doctor = useAuthStore((s) => s.currentDoctor);
  const allowed = hasCapability(doctor, CAP.PATIENT_CHART);
  const { data, isError, refetch } = useVisitReports(allowed ? visitId : null);
  if (!allowed) return null;
  if (isError)
    return (
      <p className="ts-note" role="alert">
        Could not load the reports.{" "}
        <button type="button" className="mgr-btn" onClick={() => refetch()}>
          Try again
        </button>
      </p>
    );
  if (!data || !(data.reports.length || data.notReady.length)) return null;
  return (
    <section className="vrep" aria-label="Reports to print">
      <h3 className="ts-track-hd">
        <Ico icon={Printer} size={12} /> Reports
      </h3>
      <ul className="vrep__list">
        {data.reports.map((report) => (
          <li key={report.key} className="vrep__row">
            <div className="vrep__what">
              <strong>{report.title || "Lab report"}</strong>
              <span>
                {sourceLabel(report)} · {clock(report.at)}
              </span>
              {report.pending.length ? (
                <span className="vrep__pending">Still pending: {report.pending.join(", ")}</span>
              ) : null}
            </div>
            <PdfButton
              className="mgr-btn"
              href={visitReportHref(visitId, report)}
              title={reportTitle(report.partial ? "Lab values, not signed" : "Lab report", patient)}
              fileName="lab-report.pdf"
              mimeType={report.mimeType}
              printOnly={report.partial}
              aria-label={`Print ${report.partial ? "approved values of " : ""}${
                report.title || "lab report"
              }`}
            >
              <Ico icon={Printer} size={13} /> Print
            </PdfButton>
          </li>
        ))}
        {data.notReady.map((order) => (
          <li key={order.orderId} className="vrep__row">
            <div className="vrep__what">
              <strong>{order.tests.join(", ") || "Tests"}</strong>
              <span>{order.reason}</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

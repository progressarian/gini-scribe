import { useState } from "react";
import { BadgeCheck, FileText, Printer, QrCode } from "lucide-react";
import useAuthStore from "../../../stores/authStore";
import { CAPABILITIES as CAP, hasCapability } from "../../../../shared/permissions";
import {
  labReportHref,
  useIssueLabReport,
  useStopLabReportQr,
} from "../../../queries/hooks/useGiniflowLab";
import { PdfButton } from "../../billing/counter/PdfViewer";
import { errorOf } from "../../billing/format";
import ConfirmModal from "../../ui/ConfirmModal";
import TextArea from "../../ui/TextArea";
import Ico from "../Ico";
import "./LabReportPanel.css";

const STATUS_TEXT = {
  provisional: "Provisional — not verified yet",
  changed: "Values changed after verifying — verify again",
  qr_stopped: "QR stopped — verify again to print a new one",
};

const REASON_MIN = 3;

const timeText = (at) =>
  new Date(at).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

const statusText = (report) =>
  report.status === "verified"
    ? `Verified by ${report.verifiedBy || "the lab"}, ${timeText(report.verifiedAt)}`
    : STATUS_TEXT[report.status];

const FLAG_WORDS = { HIGH: "High", H: "High", LOW: "Low", L: "Low", CRITICAL: "Critical" };

function ValuesToCheck({ results }) {
  return (
    <ul className="lrp__values">
      {results.map((r) => {
        const flag = FLAG_WORDS[String(r.flag || "").toUpperCase()];
        return (
          <li key={r.id} className={flag ? "is-flagged" : undefined}>
            <span>{r.testName}</span>
            <span>
              {r.value ?? r.valueText} {r.unit || ""}
              {flag ? <strong> {flag}</strong> : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export default function LabReportPanel({
  orderId,
  caseNo,
  patient,
  report,
  results,
  waitingFor,
  unsaved,
}) {
  const doctor = useAuthStore((s) => s.currentDoctor);
  const [dialog, setDialog] = useState(null);
  const [reason, setReason] = useState("");
  const issue = useIssueLabReport();
  const stopQr = useStopLabReportQr();
  const target = { orderId, caseNo };
  const verified = report.status === "verified";
  const canVerify = report.issuable && hasCapability(doctor, CAP.LAB_REPORT_VERIFY);

  const close = () => {
    setDialog(null);
    setReason("");
    issue.reset();
    stopQr.reset();
  };

  const patientLine = patient?.name ? (
    <p className="lrp__patient">
      <strong>{patient.name}</strong>
      {patient.fileNo ? ` · ${patient.fileNo}` : ""}
    </p>
  ) : null;

  return (
    <section className="lrp" aria-label="Lab report">
      <p className={`lrp__status lrp__status--${report.status}`} role="status">
        {verified ? <Ico as={BadgeCheck} /> : null} {statusText(report)}
      </p>
      <div className="lrp__acts">
        {canVerify && !verified ? (
          <button
            type="button"
            className="st-btn st-btn-grn"
            disabled={unsaved}
            onClick={() => setDialog("verify")}
          >
            <Ico as={BadgeCheck} /> Verify & issue report
          </button>
        ) : null}
        <PdfButton
          className="st-btn st-btn-g"
          href={labReportHref(target)}
          title={verified ? "Lab report" : "Provisional lab report"}
          fileName="lab-report.pdf"
          disabled={unsaved}
        >
          <Ico as={verified ? Printer : FileText} />{" "}
          {verified ? "Print report" : "View provisional report"}
        </PdfButton>
        {canVerify && report.qrActive ? (
          <button type="button" className="st-btn st-btn-g" onClick={() => setDialog("stop")}>
            <Ico as={QrCode} /> Stop QR
          </button>
        ) : null}
      </div>
      <span className="lr-foot__note">
        {unsaved
          ? "Save the new values first to include them in the report."
          : verified
            ? "Saved to the patient's record and the My Gini app."
            : report.issuable
              ? "A verified report has no watermark and goes to the patient's record and app."
              : "This report stays provisional. Only tests run in this lab can be verified here."}
      </span>

      <ConfirmModal
        open={dialog === "verify"}
        variant="brand"
        width={480}
        title="Verify this lab report?"
        message={
          <>
            {patientLine}
            <ValuesToCheck results={results} />
            {waitingFor.length ? (
              <p className="lrp__waiting">No values yet for: {waitingFor.join(", ")}</p>
            ) : null}
            <p>
              The final report is saved to the patient&apos;s record, and the patient is told it is
              ready.
              {report.version > 0 && report.status === "changed"
                ? " It is marked as amended, and the QR on the earlier paper opens this new version."
                : ""}
            </p>
          </>
        }
        confirmLabel={issue.isPending ? "Verifying…" : "Verify & issue"}
        busy={issue.isPending}
        error={issue.isError ? errorOf(issue.error, "Could not verify the report") : null}
        onConfirm={() =>
          issue.mutate({ ...target, fingerprint: report.fingerprint }, { onSuccess: close })
        }
        onCancel={close}
      />
      <ConfirmModal
        open={dialog === "stop"}
        title="Stop the QR on this report?"
        message={
          <>
            {patientLine}
            <p>
              The QR on papers already printed stops working for good. The report stays in the
              patient&apos;s record and app. Verify again to print one with a new QR.
            </p>
            <label className="lrp__reason">
              Reason
              <TextArea
                rows={2}
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. The paper was given to the wrong person"
              />
            </label>
          </>
        }
        confirmLabel={stopQr.isPending ? "Stopping…" : "Stop QR"}
        busy={stopQr.isPending}
        confirmDisabled={reason.trim().length < REASON_MIN}
        error={stopQr.isError ? errorOf(stopQr.error, "Could not stop the QR") : null}
        onConfirm={() => stopQr.mutate({ ...target, reason: reason.trim() }, { onSuccess: close })}
        onCancel={close}
      />
    </section>
  );
}

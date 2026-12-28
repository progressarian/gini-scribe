import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { BadgeCheck, Check, Printer, QrCode, Trash2 } from "lucide-react";
import useAuthStore from "../../../stores/authStore";
import { CAPABILITIES as CAP, hasCapability } from "../../../../shared/permissions";
import {
  labReportHref,
  useApproveLabResults,
  useIssueLabReport,
} from "../../../queries/hooks/useGiniflowLab";
import { toast } from "../../../stores/uiStore";
import PdfViewer from "../../billing/counter/PdfViewer";
import { errorOf } from "../../billing/format";
import Ico from "../Ico";
import ApproveResultsDialog from "./ApproveResultsDialog";
import { countOf } from "./labDisplay";
import PrintReportWindow from "./PrintReportWindow";
import QrOptionsDialog from "./QrOptionsDialog";
import RemoveReportPdfDialog from "./RemoveReportPdfDialog";
import { FinishWithoutRest } from "./ResultProgress";
import "./labDialogs.css";
import "./LabResultsFooter.css";

const timeText = (at) =>
  new Date(at).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

const statusText = (report, toApprove, clearing) => {
  if (toApprove.length || clearing.length)
    return [
      toApprove.length &&
        `${countOf(toApprove.length, "value")} not approved — only the lab can see ${
          toApprove.length === 1 ? "it" : "them"
        }`,
      clearing.length &&
        `${countOf(clearing.length, "removal")} not approved (${clearing.join(", ")}) — still on the patient's record`,
    ]
      .filter(Boolean)
      .join(". ");
  if (report.status === "verified")
    return `Approved by ${report.verifiedBy || "the lab"}, ${timeText(report.verifiedAt)}`;
  if (report.status === "removed")
    return "Report PDF removed — correct the wrong value and approve again, or issue the report again";
  if (report.status === "qr_stopped") return "QR stopped — issue the report again for a new one";
  if (report.status === "changed")
    return "Values changed after the report — update it in QR options";
  return report.issuable ? "Values approved — the report is not issued yet" : "Values approved";
};

export default function LabResultsFooter({
  dock,
  target,
  patient,
  data,
  saveLabel,
  saving,
  canSave,
  onSave,
  printNext,
  onPrintNext,
  wrongCount,
  unsaved,
  unsavedNames,
  toApprove,
  picked,
  canApprove,
  onPickedDone,
  approveBody,
  clearing,
  missing,
  progress,
  finishing,
  onFinish,
  onApproved,
}) {
  const doctor = useAuthStore((s) => s.currentDoctor);
  const [dialog, setDialog] = useState(null);
  const [pdf, setPdf] = useState(null);
  const approve = useApproveLabResults();
  const issue = useIssueLabReport();
  const { report, lab, results, printing } = data;
  const waiting = toApprove.length + clearing.length;
  const verified = report?.status === "verified";
  const mayIssue = hasCapability(doctor, CAP.LAB_REPORT_VERIFY);
  const canIssue =
    mayIssue && Boolean(report?.issuable && report.fingerprint) && !verified && !report.qrActive;
  const blocked = toApprove.filter((value) => value.blocked);
  const isPart = picked.length > 0 && (picked.length < toApprove.length || clearing.length > 0);
  const pickedBlocked = picked.some((value) => value.blocked);
  const hasValues = results.length > 0 || toApprove.length > 0;

  const close = () => {
    setDialog(null);
    approve.reset();
    issue.reset();
  };

  const send = (extra) =>
    approve.mutate(
      { ...target, ...approveBody, ...extra },
      {
        onSuccess: (done) => {
          setDialog(null);
          onPickedDone();
          onApproved?.(done);
        },
      },
    );
  const approveNow = (overrideReason = null) => send({ overrideReason });
  const approvePicked = (overrideReason = null) =>
    send({
      overrideReason,
      only: picked.map((value) => value.field),
      machineIds: picked.map((value) => value.machineId).filter(Boolean),
    });
  const needsReason = toApprove.some((value) => value.alarm);

  const openPdf = () =>
    setPdf({
      href: labReportHref(target),
      title: "Provisional lab report",
      fileName: "lab-report.pdf",
    });

  const openPrint = () => (printing?.values.all.tests.length ? setDialog("print") : openPdf());
  const printNow = () => {
    if (!unsaved) return openPrint();
    onPrintNext(true);
    onSave();
  };
  useEffect(() => {
    if (!printNext || unsaved || saving) return;
    onPrintNext(false);
    openPrint();
  }, [printNext, unsaved, saving]);

  const bar = (
    <div className={`lr-foot ${dock ? "lr-foot--docked" : "lr-foot--sticky"}`}>
      {report && hasValues ? (
        <p
          className={`lrp__status lrp__status--${waiting ? "provisional" : report.status}`}
          role="status"
        >
          {verified && !waiting ? <Ico as={BadgeCheck} /> : null}{" "}
          {statusText(report, toApprove, clearing)}
        </p>
      ) : null}
      <div className="lrp__acts lrp__acts--main">
        <button
          type="button"
          className={`st-btn ${canApprove ? "st-btn-g" : "st-btn-grn"}`}
          disabled={!canSave}
          onClick={onSave}
        >
          {canSave ? <Ico as={Check} /> : null}
          {saveLabel}
        </button>
        {canApprove && isPart ? (
          <button
            type="button"
            className="st-btn st-btn-grn"
            disabled={saving || approve.isPending || wrongCount > 0 || pickedBlocked}
            onClick={() =>
              picked.some((value) => value.alarm) ? setDialog("approvePicked") : approvePicked()
            }
          >
            <Ico as={BadgeCheck} />{" "}
            {approve.isPending ? "Approving…" : `Approve ${picked.length} selected`}
          </button>
        ) : null}
        {canApprove && waiting > 0 ? (
          <button
            type="button"
            className={`st-btn ${isPart ? "st-btn-g" : "st-btn-grn"}`}
            disabled={saving || approve.isPending || wrongCount > 0 || blocked.length > 0}
            onClick={() => (needsReason || clearing.length ? setDialog("approve") : approveNow())}
          >
            <Ico as={BadgeCheck} />{" "}
            {approve.isPending
              ? "Approving…"
              : toApprove.length
                ? `Approve all ${countOf(toApprove.length, "value")}`
                : `Approve ${countOf(clearing.length, "removal")}`}
          </button>
        ) : null}
        {canIssue ? (
          <button
            type="button"
            className={`st-btn ${waiting ? "st-btn-g" : "st-btn-grn"}`}
            disabled={saving || (unsaved && !lab)}
            onClick={() => setDialog("issue")}
          >
            <Ico as={QrCode} /> Issue report
          </button>
        ) : null}
        {hasValues ? (
          <button
            type="button"
            className="st-btn st-btn-g"
            disabled={unsaved && (!lab || !canSave)}
            onClick={printNow}
          >
            <Ico as={Printer} /> {unsaved && lab ? "Save and print" : "Print"}
          </button>
        ) : null}
        {report?.issuable && report.qrActive && mayIssue ? (
          <button type="button" className="st-btn st-btn-g" onClick={() => setDialog("qr")}>
            <Ico as={QrCode} /> QR options
          </button>
        ) : null}
        {report?.hasPdf && mayIssue ? (
          <button type="button" className="st-btn st-btn-red" onClick={() => setDialog("remove")}>
            <Ico as={Trash2} /> Remove PDF
          </button>
        ) : null}
        {onFinish ? (
          <FinishWithoutRest
            progress={progress}
            patient={patient}
            unsaved={unsavedNames}
            busy={finishing}
            onFinish={onFinish}
          />
        ) : null}
      </div>
      {blocked.length ? (
        <span className="lr-foot__note lr-foot__note--warn" role="alert">
          Before approving, change or remove: {blocked.map((value) => value.name).join(", ")}.
        </span>
      ) : null}
      {approve.isError && !dialog?.startsWith("approve") ? (
        <span className="lr-foot__note lr-foot__note--warn" role="alert">
          {errorOf(approve.error, "Could not approve. Try again")}
        </span>
      ) : null}
      {canApprove && waiting > 0 && missing.length ? (
        <span className="lr-foot__note">No values yet for: {missing.join(", ")}</span>
      ) : null}
      {approve.data?.reportError ? (
        <span className="lr-foot__note lr-foot__note--warn" role="alert">
          Values approved, but the report was not issued: {approve.data.reportError}
        </span>
      ) : null}
      {approve.data?.fileError || issue.data?.fileError ? (
        <span className="lr-foot__note lr-foot__note--warn" role="alert">
          {approve.data?.fileError || issue.data?.fileError}
        </span>
      ) : null}
      {approve.data?.skipped?.length ? (
        <span className="lr-foot__note lr-foot__note--warn" role="alert">
          Not approved: {approve.data.skipped.join(", ")}. The patient already has a result for this
          date from another report, so approving again will not change it. Clear the value here to
          print the signed report.
        </span>
      ) : null}
      <span className="lr-foot__note">
        {unsaved && hasValues && !lab ? "Save the new values first to print them. " : ""}
        {lab
          ? "Save keeps values inside the lab. Doctors and the patient see them after a lab admin approves. Tick values to approve only those; the rest stay in the lab. When every value is approved, the report is saved as a file in the patient record."
          : "Empty rows are skipped. Saved values go to the doctor."}
      </span>
    </div>
  );

  return (
    <>
      {dock ? createPortal(bar, dock) : bar}
      {dialog === "approve" ? (
        <ApproveResultsDialog
          patient={patient}
          values={toApprove}
          clearing={clearing}
          missing={missing}
          report={report}
          busy={approve.isPending}
          error={approve.isError ? errorOf(approve.error, "Could not approve. Try again") : null}
          onCancel={close}
          onApprove={approveNow}
        />
      ) : null}
      {dialog === "approvePicked" ? (
        <ApproveResultsDialog
          patient={patient}
          values={picked}
          clearing={[]}
          missing={[]}
          report={report}
          held={toApprove.length - picked.length}
          busy={approve.isPending}
          error={approve.isError ? errorOf(approve.error, "Could not approve. Try again") : null}
          onCancel={close}
          onApprove={approvePicked}
        />
      ) : null}
      {dialog === "issue" ? (
        <ApproveResultsDialog
          patient={patient}
          values={[]}
          clearing={[]}
          missing={missing}
          report={report}
          waiting={toApprove.length}
          busy={issue.isPending}
          error={issue.isError ? errorOf(issue.error, "Could not issue. Try again") : null}
          onCancel={close}
          onApprove={() =>
            issue.mutate(
              { ...target, fingerprint: report.fingerprint },
              { onSuccess: () => setDialog(null) },
            )
          }
        />
      ) : null}
      {dialog === "print" ? (
        <PrintReportWindow
          target={target}
          patient={patient}
          printing={printing}
          report={report}
          missing={missing}
          mayIssue={mayIssue}
          onClose={close}
        />
      ) : null}
      {dialog === "qr" ? (
        <QrOptionsDialog
          target={target}
          patient={patient}
          report={report}
          waiting={toApprove.length}
          missing={missing}
          onClose={close}
        />
      ) : null}
      {dialog === "remove" ? (
        <RemoveReportPdfDialog
          target={
            target.caseNo
              ? { kind: "case", ref: target.caseNo }
              : { kind: "order", ref: target.orderId }
          }
          patient={patient}
          onClose={close}
          onDone={(message) => {
            close();
            toast(message, "success");
          }}
        />
      ) : null}
      <PdfViewer pdf={pdf} onClose={() => setPdf(null)} />
    </>
  );
}

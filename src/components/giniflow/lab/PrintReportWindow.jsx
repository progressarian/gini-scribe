import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ListChecks, Printer, Settings2, TestTubes, X } from "lucide-react";
import useBodyScrollLock from "../../../hooks/useBodyScrollLock";
import useDebounced from "../../../hooks/useDebounced";
import usePrintBlob from "../../../hooks/usePrintBlob";
import {
  useIssueLabReport,
  useLabReportPrint,
  useSaveReportCopy,
} from "../../../queries/hooks/useGiniflowLab";
import { toast } from "../../../stores/uiStore";
import { errorOf } from "../../billing/format";
import SortableList from "../../rxLayout/SortableList";
import Checkbox from "../../ui/Checkbox";
import { PdfFrame } from "../../visit/PdfViewerModal";
import Ico from "../Ico";
import { countOf } from "./labDisplay";
import PrintSettingsFields, {
  PRINT_WINDOW_OPTIONS,
  PageBreakField,
  PrintSelect,
} from "./PrintSettingsFields";
import PrintResultsPicker, { resultKey } from "./PrintResultsPicker";
import SaveCopyDialog from "./SaveCopyDialog";
import PatientMeta from "./PatientMeta";
import "./labRoom.css";
import "./PrintReportWindow.css";

const VALUES = [
  { value: "all", label: "All values" },
  { value: "approved", label: "Approved only" },
  { value: "waiting", label: "Not approved only" },
];

const ticked = (names) => names.map((name) => ({ name, on: true }));

const offReasons = ({ signed, hasApproved, hasQr }) => {
  const unsigned = signed ? null : hasApproved ? "approved values only" : "after approval";
  return {
    finalBy: unsigned,
    qr: unsigned || (hasQr ? null : "no QR on this report"),
    signature: unsigned,
    signedBy: unsigned,
  };
};

const openingValues = ({ all, approved }) =>
  !all.signed && !all.issuable && approved.tests.length && (approved.signed || approved.issuable)
    ? "approved"
    : "all";

const leftOutNote = ({ missing, leavesOut }) =>
  [
    leavesOut && " Values not approved yet are left out.",
    missing.length > 0 && ` Still pending: ${missing.join(", ")}.`,
  ]
    .filter(Boolean)
    .join("");

const paperNote = ({ signed, needsIssue, mayIssue, qrActive, missing, leavesOut, savesItself }) => {
  const leftOut = leftOutNote({ missing, leavesOut });
  if (signed) return `Signed report with approved values.${leftOut}`;
  if (!needsIssue)
    return "Some values are not approved yet, so the paper is marked “Provisional Report”.";
  if (!mayIssue) return "Ask a lab admin to issue the report first.";
  const first = qrActive
    ? "Print first updates the report on the same QR and tells the patient."
    : "Print first issues the report and tells the patient.";
  return `${first} The “Preview” mark is then removed.${
    savesItself ? " The saved file has all tests and results, in the default print settings." : ""
  }${leftOut}`;
};

function Section({ icon, title, children }) {
  return (
    <details className="dp-sec prw__card" open>
      <summary className="dp-sec-title">
        <Ico as={icon} /> {title}
      </summary>
      <div className="prw__body">{children}</div>
    </details>
  );
}

function Preview({ pdf, status, failed, onRetry }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!pdf) return undefined;
    const next = URL.createObjectURL(pdf);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [pdf]);
  return (
    <section className="dp-sec prw__preview" aria-label="Report preview">
      <div className="prw__status">
        <h3 className="dp-sec-title">Preview</h3>
        <span role="status">{status}</span>
        {failed ? (
          <button type="button" className="st-btn st-btn-g" onClick={onRetry}>
            Try again
          </button>
        ) : null}
      </div>
      {url ? <PdfFrame key={url} src={url} /> : <div className="prw__blank" aria-hidden="true" />}
    </section>
  );
}

export default function PrintReportWindow({
  target,
  patient,
  printing,
  report,
  missing,
  mayIssue,
  onClose,
}) {
  const id = useId();
  const closeRef = useRef(null);
  const [values, setValues] = useState(() => openingValues(printing.values));
  const { signed, issuable } = printing.values[values];
  const needsIssue = !signed && issuable;
  const issue = useIssueLabReport();
  const [printNext, setPrintNext] = useState(false);
  const saveCopy = useSaveReportCopy();
  const [saveFile, setSaveFile] = useState(null);
  const [savedBefore, setSavedBefore] = useState(null);
  const savesItself = needsIssue && Boolean(printing.values.all.issuable) && !missing.length;
  const canSave =
    values !== "waiting" && (printing.values.all.signed || printing.values.all.issuable);
  const saveOff = canSave
    ? null
    : values === "waiting"
      ? "approved values only"
      : "after every value is approved";
  const ticksSave = canSave && (saveFile ?? savesItself);
  const [tests, setTests] = useState(() => ticked(printing.values[values].tests));
  const [settings, setSettings] = useState(printing.settings);
  const [leftOut, setLeftOut] = useState(() => new Set());
  const results = printing.results[values];
  const chosen = tests.filter((test) => test.on).map((test) => test.name);
  const picked = chosen.filter((test) =>
    (results[test] || []).some((result) => !leftOut.has(resultKey(test, result))),
  );
  const leaveOut = picked.flatMap((test) =>
    results[test]
      .filter((result) => leftOut.has(resultKey(test, result)))
      .map((result) => ({ test, result })),
  );
  const all = chosen.length === tests.length;
  const body = JSON.stringify({ tests: picked, values, settings, leaveOut });
  const bodyKey = useDebounced(body, 400);
  const preview = useLabReportPrint(target, bodyKey, {
    enabled: JSON.parse(bodyKey).tests.length > 0,
    signed,
  });
  const printBlob = usePrintBlob();
  const settled = body === bodyKey && !preview.isFetching && !preview.isError;
  const ready = picked.length > 0 && settled && Boolean(preview.data);
  useBodyScrollLock();

  const printPaper = () => printBlob(preview.data, "lab report");
  const save = (again) =>
    saveCopy.mutate(
      { ...target, tests: picked, settings, leaveOut, again },
      {
        onSuccess: () => {
          setSavedBefore(null);
          toast("Report saved in the patient's files", "success");
          printPaper();
        },
        onError: (e) => {
          if (e.response?.data?.code === "already_saved")
            setSavedBefore(errorOf(e, "This report was already saved as a file."));
        },
      },
    );
  const finish = () => (ticksSave ? save(false) : printPaper());
  const print = () => {
    if (!needsIssue) return finish();
    issue.mutate(
      { ...target, fingerprint: report.fingerprint, saveFile: savesItself && ticksSave },
      {
        onSuccess: ({ fileSaved, fileError }) => {
          if (savesItself) setSaveFile(false);
          if (fileError) toast(fileError, "error");
          else if (fileSaved) toast("Report saved in the patient's files", "success");
          setPrintNext(true);
        },
      },
    );
  };
  useEffect(() => {
    if (!printNext || needsIssue || !ready) return;
    setPrintNext(false);
    finish();
  }, [printNext, needsIssue, ready]);

  useEffect(() => {
    const opener = document.activeElement;
    closeRef.current?.focus();
    return () => opener?.focus?.();
  }, []);
  useEffect(() => {
    if (savedBefore) return undefined;
    const onKey = (e) => {
      if (e.key !== "Escape" || e.target.closest?.('[role="listbox"]')) return;
      e.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose, savedBefore]);

  const change = (patch) => setSettings((current) => ({ ...current, ...patch }));
  const tick = (name, on) =>
    setTests((current) => current.map((test) => (test.name === name ? { ...test, on } : test)));
  const pickValues = (next) => {
    setValues(next);
    setTests(ticked(printing.values[next].tests));
  };
  const tickAll = (on) => setTests((current) => current.map((test) => ({ ...test, on })));

  const status = !picked.length
    ? "Tick at least one test and result to print"
    : preview.isError
      ? "Could not load the preview."
      : settled
        ? needsIssue
          ? "How the signed report will print"
          : "Exactly as it prints"
        : "Updating…";

  const count = picked.length ? ` ${countOf(picked.length, "test")}` : "";
  const printLabel =
    issue.isPending || printNext
      ? "Updating the report…"
      : saveCopy.isPending
        ? "Saving the file…"
        : needsIssue
          ? `${report.qrActive ? "Update" : "Issue"} report and print${count}`
          : `Print${count}`;

  return createPortal(
    <div
      className="gf gf-layer prw"
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      data-popover-layer=""
    >
      <div className="lab-pane prw__window">
        <header className="dp-head prw__head">
          <h2 id={`${id}-title`} className="dp-name">
            Print report
          </h2>
          <p>
            <strong>{patient?.name}</strong>
            <PatientMeta patient={patient} />
          </p>
          <button
            type="button"
            ref={closeRef}
            className="st-btn st-btn-g prw__x"
            aria-label="Close print window"
            onClick={onClose}
          >
            <Ico as={X} />
          </button>
        </header>
        <div className="prw__layout">
          <Preview
            pdf={picked.length ? preview.data : null}
            status={status}
            failed={preview.isError && picked.length > 0}
            onRetry={preview.refetch}
          />
          <div className="prw__side">
            <Section icon={Settings2} title="PDF settings">
              <PrintSettingsFields
                settings={settings}
                onChange={change}
                options={PRINT_WINDOW_OPTIONS}
                off={{
                  ...offReasons({
                    ...printing,
                    signed: signed || needsIssue,
                    hasApproved: printing.values.approved.tests.length > 0,
                  }),
                  subcategoryLines: settings.subcategories ? null : "names are off",
                }}
              />
              {printing.hasSignatory || !(signed || needsIssue) ? null : (
                <p className="prw__note">
                  No signatory is saved in Lab settings, so the paper prints the approver&apos;s
                  name and a line to sign by hand.
                </p>
              )}
            </Section>
            <Section icon={TestTubes} title="Tests and order">
              <PrintSelect
                label="Values"
                value={values}
                options={VALUES.map((option) => ({
                  ...option,
                  disabled: !printing.values[option.value].tests.length,
                }))}
                onChange={pickValues}
              />
              <PageBreakField settings={settings} onChange={change} />
              <div className="prw__pick">
                <label>
                  <Checkbox
                    checked={all}
                    indeterminate={chosen.length > 0 && !all}
                    onChange={tickAll}
                  />
                  <span>Select all</span>
                </label>
                <span role="status">
                  {chosen.length} of {countOf(tests.length, "test")} selected
                </span>
              </div>
              <SortableList
                items={tests}
                idOf={(test) => test.name}
                labelOf={(test) => test.name}
                onChange={setTests}
                renderItem={(test, index) => (
                  <label className="prw__test">
                    <Checkbox checked={test.on} onChange={(on) => tick(test.name, on)} />
                    <span>
                      {index + 1}. {test.name}
                    </span>
                  </label>
                )}
              />
              <p className="prw__note">
                Changes here are for this print only. The saved report stays the same.
              </p>
            </Section>
            {chosen.length ? (
              <Section icon={ListChecks} title="Results to print">
                <PrintResultsPicker
                  tests={chosen}
                  results={results}
                  leftOut={leftOut}
                  onChange={setLeftOut}
                />
              </Section>
            ) : null}
          </div>
        </div>
        <footer className="prw__foot">
          <p>
            {issue.isError
              ? errorOf(issue.error, "Could not update the report. Try again")
              : saveCopy.isError && !savedBefore
                ? errorOf(
                    saveCopy.error,
                    "Could not save the file. Try again, or untick it to print",
                  )
                : paperNote({
                    signed,
                    needsIssue,
                    mayIssue,
                    missing,
                    leavesOut: values === "approved" && printing.values.waiting.tests.length > 0,
                    qrActive: report.qrActive,
                    savesItself: savesItself && ticksSave,
                  })}
          </p>
          <label className={`prw__save${saveOff ? " is-off" : ""}`}>
            <Checkbox
              checked={ticksSave}
              disabled={Boolean(saveOff) || saveCopy.isPending || issue.isPending}
              onChange={(on) => {
                saveCopy.reset();
                setSaveFile(on);
              }}
            />
            <span>
              Save as file in patient record{saveOff ? <small> ({saveOff})</small> : null}
            </span>
          </label>
          <button type="button" className="st-btn st-btn-g" onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className="st-btn st-btn-grn"
            disabled={
              !ready ||
              issue.isPending ||
              saveCopy.isPending ||
              printNext ||
              (needsIssue && !mayIssue)
            }
            onClick={print}
          >
            <Ico as={Printer} /> {printLabel}
          </button>
        </footer>
      </div>
      {savedBefore ? (
        <SaveCopyDialog
          patient={patient}
          message={savedBefore}
          busy={saveCopy.isPending}
          error={
            saveCopy.isError && saveCopy.error.response?.data?.code !== "already_saved"
              ? errorOf(saveCopy.error, "Could not save the file")
              : null
          }
          onSave={() => save(true)}
          onSkip={() => {
            setSavedBefore(null);
            printPaper();
          }}
          onCancel={() => setSavedBefore(null)}
        />
      ) : null}
    </div>,
    document.body,
  );
}

import { useEffect, useState } from "react";
import {
  LAB_TEXT_HINT,
  isPrintableLabText,
  normalizeLabReportLayout,
} from "../../../shared/labReportLayout.js";
import {
  useLabReportLayout,
  useResetLabReportLayout,
  useSaveLabReportLayout,
} from "../../queries/hooks/useLabReportLayout";
import LoadingRows from "../giniflow/LoadingRows.jsx";
import { toast } from "../../stores/uiStore.js";
import ConfirmModal from "../ui/ConfirmModal.jsx";
import InfoTip from "../ui/InfoTip.jsx";
import LabReportBodyForm from "./LabReportBodyForm.jsx";
import { LabReportEndForm, LabReportFooterForm } from "./LabReportFooterForm.jsx";
import LabReportHeaderForm from "./LabReportHeaderForm.jsx";
import LabReportPageForm from "./LabReportPageForm.jsx";
import LabReportPreview from "./LabReportPreview.jsx";
import "../../pages/PrescriptionFooterPage.css";
import "./LabReportLayout.css";

const errorText = (e, fallback) => e?.response?.data?.error || fallback;

const textsIn = (value) => {
  if (typeof value === "string") return [value];
  return value && typeof value === "object" ? Object.values(value).flatMap(textsIn) : [];
};

const payloadFrom = (form, saved) =>
  normalizeLabReportLayout({
    ...form,
    header: {
      ...form.header,
      name: form.header.name.trim() || saved.header.name,
      address: form.header.address.trim() || saved.header.address,
      phone: form.header.phone.trim() || saved.header.phone,
    },
  });

function Part({ id, title, children }) {
  return (
    <section className="rxf__part" aria-labelledby={id}>
      <h2 className="rxf__partTitle" id={id}>
        {title}
      </h2>
      {children}
    </section>
  );
}

function LayoutEditor({ saved }) {
  const [form, setForm] = useState(saved);
  const [resetting, setResetting] = useState(false);
  const save = useSaveLabReportLayout();
  const reset = useResetLabReportLayout();

  const payload = payloadFrom(form, saved);
  const dirty = JSON.stringify(payload) !== JSON.stringify(saved);
  const unprintable = textsIn(payload).find((text) => !isPrintableLabText(text));
  const busy = save.isPending || reset.isPending;

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const change = (patch) => setForm((f) => ({ ...f, ...patch }));
  const changePart = (part) => (patch) =>
    setForm((f) => ({ ...f, [part]: { ...f[part], ...patch } }));

  const submit = (e) => {
    e.preventDefault();
    if (!dirty || busy || unprintable) return;
    save.mutate(payload, {
      onSuccess: (next) => {
        setForm(next);
        toast("Saved — lab reports now use this layout", "success");
      },
      onError: (err) => toast(errorText(err, "Could not save the layout"), "error"),
    });
  };

  const confirmReset = () =>
    reset.mutate(undefined, {
      onSuccess: (next) => {
        setForm(next);
        setResetting(false);
        toast("Lab report layout reset", "success");
      },
    });

  return (
    <div className="rxf lrl">
      <form className="rxf__main" onSubmit={submit}>
        <Part id="lrl-page" title="Page">
          <LabReportPageForm margins={form.margins} onChange={changePart("margins")} />
        </Part>
        <Part id="lrl-header" title="Header">
          <LabReportHeaderForm
            header={form.header}
            saved={saved.header}
            onChange={changePart("header")}
          />
        </Part>
        <Part id="lrl-body" title="Body">
          <LabReportBodyForm
            patientBlock={form.patientBlock}
            onPatientBlock={changePart("patientBlock")}
            patientFields={form.patientFields}
            results={form.results}
            onPatientFields={(patientFields) => change({ patientFields })}
            onResults={changePart("results")}
          />
        </Part>
        <Part id="lrl-end" title="End of the report">
          <LabReportEndForm
            qr={form.qr}
            onQr={changePart("qr")}
            showSignatures={form.showSignatures}
            signatories={form.signatories}
            signaturePlacement={form.signaturePlacement}
            onSignaturePlacement={(signaturePlacement) => change({ signaturePlacement })}
            onShowSignatures={(showSignatures) => change({ showSignatures })}
            onSignatories={(signatories) => change({ signatories })}
          />
        </Part>
        <Part id="lrl-footer" title="Footer">
          <LabReportFooterForm footer={form.footer} onChange={changePart("footer")} />
        </Part>

        {unprintable ? (
          <p className="rxf__warn" role="alert">
            {LAB_TEXT_HINT}. Check: “{unprintable.slice(0, 60)}”
          </p>
        ) : null}
        <div className="rxf__actions">
          <button className="rxf__save" type="submit" disabled={!dirty || busy || !!unprintable}>
            {save.isPending ? "Saving…" : "Save"}
          </button>
          <button
            type="button"
            className="rxf__reset"
            disabled={!dirty || busy}
            onClick={() => setForm(saved)}
          >
            Discard changes
          </button>
          <button
            type="button"
            className="rxf__reset"
            disabled={busy}
            onClick={() => setResetting(true)}
          >
            Reset to default
          </button>
          <span className="rxf__note" aria-live="polite">
            {dirty ? "You have unsaved changes." : "All changes saved."}
          </span>
          <InfoTip label="where this layout is used">
            Used for reports printed from values typed in the lab. Reports already verified, and
            files uploaded or sent by outside labs, keep their own look.
          </InfoTip>
        </div>
      </form>
      <LabReportPreview layout={payload} valid={!unprintable} />
      <ConfirmModal
        open={resetting}
        title="Reset the lab report layout?"
        message="Every option on this page goes back to its default. Uploaded images stay. Reports already verified do not change."
        confirmLabel={reset.isPending ? "Resetting…" : "Reset layout"}
        busy={reset.isPending}
        error={reset.isError ? errorText(reset.error, "Could not reset the layout") : null}
        onConfirm={confirmReset}
        onCancel={() => {
          reset.reset();
          setResetting(false);
        }}
      />
    </div>
  );
}

export default function LabReportLayoutCard() {
  const { data, isLoading, refetch } = useLabReportLayout();
  if (isLoading) return <LoadingRows label="Loading the report layout…" type="lines" rows={6} />;
  if (!data)
    return (
      <p className="rxf__hint" role="alert">
        Couldn&apos;t load the lab report layout.{" "}
        <button type="button" className="rxf__add" onClick={() => refetch()}>
          Try again
        </button>
      </p>
    );
  return <LayoutEditor saved={data} />;
}

import { useState } from "react";
import { usePrintDefaults, useSavePrintDefaults } from "../../queries/hooks/useLabReportLayout";
import { toast } from "../../stores/uiStore";
import LoadingRows from "../giniflow/LoadingRows";
import PrintSettingsFields, { PageBreakField } from "../giniflow/lab/PrintSettingsFields";
import "./PrintDefaultsCard.css";

export default function PrintDefaultsCard() {
  const { data, isLoading, refetch } = usePrintDefaults();
  const save = useSavePrintDefaults();
  const [draft, setDraft] = useState(null);

  if (isLoading)
    return (
      <div className="flow-card">
        <LoadingRows label="Loading the print options…" type="lines" rows={4} />
      </div>
    );
  if (!data)
    return (
      <div className="flow-card fset__cardsub" role="alert">
        Could not load the print options.{" "}
        <button
          type="button"
          className="flow-btn flow-btn-ghost flow-btn-mini"
          onClick={() => refetch()}
        >
          Try again
        </button>
      </div>
    );

  const settings = { ...data, ...draft };
  const dirty = Object.keys(data).some((key) => settings[key] !== data[key]);
  const change = (patch) => setDraft((current) => ({ ...current, ...patch }));
  const submit = () =>
    save.mutate(settings, {
      onSuccess: () => {
        setDraft(null);
        toast("Print options saved", "success");
      },
      onError: (e) =>
        toast(e?.response?.data?.error || "Could not save the print options", "error"),
    });

  return (
    <section className="flow-card" aria-labelledby="print-defaults-title">
      <h2 className="flow-sec-title" id="print-defaults-title">
        Print options
      </h2>
      <p className="fset__cardsub">
        The print window opens with these choices every time. Staff can still change them for one
        print. Final by, QR code and signature appear only on an approved report. Sub category names
        and lines are set in Report layout.
      </p>
      <div className="lab-print-defaults">
        <PrintSettingsFields settings={settings} onChange={change} />
        <PageBreakField settings={settings} onChange={change} />
      </div>
      <div className="bill-ui__acts">
        <button
          type="button"
          className="flow-btn flow-btn-primary"
          disabled={!dirty || save.isPending}
          onClick={submit}
        >
          {save.isPending ? "Saving…" : "Save options"}
        </button>{" "}
        <button
          type="button"
          className="flow-btn flow-btn-ghost"
          disabled={!dirty || save.isPending}
          onClick={() => setDraft(null)}
        >
          Discard changes
        </button>
      </div>
    </section>
  );
}

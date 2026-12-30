import { useState } from "react";
import { ChartColumn, ClipboardList, Download, Users } from "lucide-react";
import FormField from "../../components/ui/FormField";
import { DateInput } from "../../components/pharmacy/Fields";
import { ListEmpty, ListFailed, ListLoading } from "../../components/pharmacy/ListStates";
import PharmacyShell from "../../components/pharmacy/PharmacyShell";
import PharmacyTabs from "../../components/pharmacy/PharmacyTabs";
import RxTakenCharts from "../../components/pharmacy/rxTaken/RxTakenCharts";
import RxTakenPatients from "../../components/pharmacy/rxTaken/RxTakenPatients";
import RxTakenTotals from "../../components/pharmacy/rxTaken/RxTakenTotals";
import { errorText } from "../../components/pharmacy/rxTaken/rxTakenText";
import useRxTakenList from "../../components/pharmacy/rxTaken/useRxTakenList";
import { localDate, showDate } from "../../components/pharmacy/format";
import useUrlState from "../../hooks/useUrlState";
import { downloadFile } from "../../lib/downloadBlob";
import { rxTakenExportUrl, useRxTakenSummary } from "../../queries/hooks/usePharmacyReports";
import { toast } from "../../stores/uiStore";
import { RX_COLLECT_DAYS } from "../../../shared/pharmacyVocab";

const TABS = [
  { key: "graphs", icon: ChartColumn, label: "Graphs" },
  { key: "patients", icon: Users, label: "Patient list" },
];
const HOW_COUNTED = `A prescription counts as taken only when the patient has a pharmacy bill made on the day it was written or within ${RX_COLLECT_DAYS} days after, before their next prescription. Marking a medicine as given does not count. Prescriptions from before the first pharmacy bill are left out, and so are sales without a prescription, IPD sales and department issues.`;

export default function PharmacyRxTakenPage() {
  const [tabParam, setTab] = useUrlState("tab", "graphs");
  const tab = TABS.some((t) => t.key === tabParam) ? tabParam : "graphs";
  const [from, setFrom] = useUrlState("from", localDate(-29));
  const [to, setTo] = useUrlState("to", localDate());
  const [downloading, setDownloading] = useState(false);
  const badRange = from > to;
  const period = { from, to };
  const list = useRxTakenList(period);
  const summary = useRxTakenSummary(period, { enabled: !badRange });

  const countedFrom = summary.data?.counted_from;
  const notStarted = Boolean(summary.data) && (!countedFrom || countedFrom > summary.data.to);

  const changeDate = (setter) => (value) => {
    setter(value);
    list.setPage(1);
  };

  const download = async () => {
    setDownloading(true);
    try {
      await downloadFile(
        rxTakenExportUrl(tab === "patients" ? list.filters : period),
        "Pharmacy_prescriptions_taken.xlsx",
      );
    } catch (err) {
      toast(err.message || "The download failed. Try again.", "error");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <PharmacyShell
      icon={ClipboardList}
      title="Prescriptions taken"
      info={HOW_COUNTED}
      actions={
        <button
          type="button"
          className="station-bar-btn"
          disabled={downloading || badRange || !summary.data?.totals.prescriptions}
          onClick={download}
        >
          <Download size={15} aria-hidden="true" />
          {downloading ? "Preparing…" : "Download Excel"}
        </button>
      }
    >
      <section className="flow-card" aria-label="Period">
        <div className="bill-form phr-pick ptop-filters">
          <FormField label="From" error={badRange ? "From must be on or before To." : null}>
            <DateInput value={from} maxDate={to} onChange={changeDate(setFrom)} />
          </FormField>
          <FormField label="To">
            <DateInput value={to} maxDate={localDate()} onChange={changeDate(setTo)} />
          </FormField>
        </div>
      </section>

      {summary.isError ? (
        <ListFailed onRetry={summary.refetch}>
          {errorText(summary, "Unable to load the totals. Please try again.")}
        </ListFailed>
      ) : !summary.data ? (
        <ListLoading rows={3}>Loading the totals…</ListLoading>
      ) : notStarted ? (
        <section className="flow-card" aria-label="Not started">
          <ListEmpty>
            {countedFrom
              ? `The first pharmacy bill was on ${showDate(countedFrom)}. Choose dates from that day on.`
              : "No pharmacy bills yet. This report starts counting from the day of the first bill."}
          </ListEmpty>
        </section>
      ) : (
        <>
          {countedFrom > summary.data.from ? (
            <p className="phs-meta">
              Counted from {showDate(countedFrom)}, the day of the first pharmacy bill.
            </p>
          ) : null}
          <section aria-label="Totals">
            <RxTakenTotals data={summary.data} />
          </section>
          <PharmacyTabs
            tabs={TABS}
            value={tab}
            onChange={setTab}
            label="Prescriptions taken views"
            idPrefix="prt"
          >
            {tab === "graphs" ? (
              <RxTakenCharts period={period} summary={summary.data} enabled={!badRange} />
            ) : (
              <RxTakenPatients list={list} enabled={!badRange} />
            )}
          </PharmacyTabs>
        </>
      )}
    </PharmacyShell>
  );
}

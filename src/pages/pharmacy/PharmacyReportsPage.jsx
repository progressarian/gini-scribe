import { useState } from "react";
import { Link } from "react-router-dom";
import {
  BookLock,
  CalendarX,
  Download,
  FileBarChart,
  HandCoins,
  IndianRupee,
  Percent,
  Scale,
  Truck,
  Wallet,
  Warehouse,
} from "lucide-react";
import FormField from "../../components/ui/FormField";
import { DateInput } from "../../components/pharmacy/Fields";
import { downloadFile } from "../../lib/downloadBlob";
import { inr, localDate, showDate } from "../../components/pharmacy/format";
import { toast } from "../../stores/uiStore";
import { reportExportUrl, useReport, useReportList } from "../../queries/hooks/usePharmacyReports";
import { SALE_TYPE_LABEL, PAYMENT_MODE_LABEL } from "../../../shared/pharmacyVocab";
import useUrlState from "../../hooks/useUrlState";
import PharmacyShell from "../../components/pharmacy/PharmacyShell";
import PharmacyTabs from "../../components/pharmacy/PharmacyTabs";
import CardTitle from "../../components/pharmacy/CardTitle";
import { ListEmpty, ListFailed, ListLoading } from "../../components/pharmacy/ListStates";
import TableLoading from "../../components/ui/TableLoading";

const REPORT_ICON = {
  sales: IndianRupee,
  collections: Wallet,
  gst: Percent,
  purchases: Truck,
  h1_register: BookLock,
  expiry_loss: CalendarX,
  stock_value: Warehouse,
  dues: HandCoins,
  stock_report: Scale,
};
const WORDS = { sale_type: SALE_TYPE_LABEL, mode: PAYMENT_MODE_LABEL };

function cell(column, value) {
  if (value === null || value === undefined || value === "") return "—";
  if (column.type === "money") return inr(value);
  if (column.type === "int") return Number(value).toLocaleString("en-IN");
  if (column.type === "date") return showDate(String(value).slice(0, 10));
  return WORDS[column.key]?.[value] ?? String(value);
}

const numeric = (column) => column.type === "money" || column.type === "int";

function ReportTable({ result, loading }) {
  if (!result.rows.length) {
    return <ListEmpty>Nothing to show for this period.</ListEmpty>;
  }
  const hasTotals = Object.keys(result.totals).length > 0;
  return (
    <div className="fset__scroll">
      <TableLoading loading={loading} />
      <table className="flow-table phs-table" aria-label={result.label}>
        <thead>
          <tr>
            {result.columns.map((c) => (
              <th key={c.key} className={numeric(c) ? "phs-num" : undefined}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, i) => (
            <tr key={i}>
              {result.columns.map((c) => (
                <td key={c.key} data-label={c.label} className={numeric(c) ? "phs-num" : undefined}>
                  {cell(c, row[c.key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {hasTotals ? (
          <tfoot>
            <tr className="phr-total">
              {result.columns.map((c, i) => (
                <td key={c.key} className={numeric(c) ? "phs-num" : undefined}>
                  {i === 0 ? "Total" : c.key in result.totals ? cell(c, result.totals[c.key]) : ""}
                </td>
              ))}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

export default function PharmacyReportsPage() {
  const list = useReportList();
  const [reportParam, setReport] = useUrlState("report", "");
  const reports = list.data ?? [];
  const key = reports.some((r) => r.key === reportParam) ? reportParam : reports[0]?.key;
  const chosen = reports.find((r) => r.key === key);
  const [from, setFrom] = useUrlState("from", localDate(-6));
  const [to, setTo] = useUrlState("to", localDate());
  const [downloading, setDownloading] = useState(false);
  const badRange = chosen?.dated && from > to;
  const period = chosen?.dated ? { from, to } : {};
  const result = useReport(key, period, { enabled: Boolean(chosen) && !badRange });

  const shown = result.data?.key === key ? result.data : null;

  const download = async () => {
    setDownloading(true);
    try {
      await downloadFile(reportExportUrl(key, period), `Pharmacy_${key}.xlsx`);
    } catch (err) {
      toast(err.message || "The download failed. Try again.", "error");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <PharmacyShell
      icon={FileBarChart}
      title="Pharmacy reports"
      info="Sales, GST, collections, purchases, registers and stock"
      actions={
        <>
          <Link className="station-bar-btn" to="/pharmacy/reports/top-items">
            Top selling items
          </Link>
          <button
            type="button"
            className="station-bar-btn"
            disabled={!shown || downloading || badRange}
            onClick={download}
          >
            <Download size={15} aria-hidden="true" />
            {downloading ? "Preparing…" : "Download Excel"}
          </button>
        </>
      }
    >
      {list.isError ? (
        <ListFailed onRetry={list.refetch}>
          Unable to load the reports. Please try again.
        </ListFailed>
      ) : !chosen ? (
        <ListLoading>Loading the reports…</ListLoading>
      ) : (
        <div className="phr-tabs">
          <PharmacyTabs
            tabs={reports.map((r) => ({
              key: r.key,
              label: r.label,
              icon: REPORT_ICON[r.key] ?? FileBarChart,
            }))}
            value={key}
            onChange={setReport}
            label="Pharmacy reports"
            idPrefix="phr"
          >
            <section className="flow-card" aria-labelledby="phr-result-title">
              <div className="fset__cardhead">
                <CardTitle
                  icon={REPORT_ICON[key] ?? FileBarChart}
                  id="phr-result-title"
                  info={chosen.description}
                >
                  {chosen.label}
                </CardTitle>
                {shown ? <span className="fset__count">{shown.rows.length}</span> : null}
              </div>
              {chosen.dated ? (
                <div className="bill-form phr-pick">
                  <FormField label="From" error={badRange ? "From must be on or before To." : null}>
                    <DateInput value={from} maxDate={to} onChange={setFrom} />
                  </FormField>
                  <FormField label="To">
                    <DateInput value={to} maxDate={localDate()} onChange={setTo} />
                  </FormField>
                </div>
              ) : null}
              {result.isError ? (
                <ListFailed onRetry={result.refetch}>
                  {result.error?.response?.data?.error ??
                    "Unable to load the report. Please try again."}
                </ListFailed>
              ) : !shown ? (
                <ListLoading>Loading the report…</ListLoading>
              ) : (
                <ReportTable result={shown} loading={result.isFetching} />
              )}
            </section>
          </PharmacyTabs>
        </div>
      )}
    </PharmacyShell>
  );
}

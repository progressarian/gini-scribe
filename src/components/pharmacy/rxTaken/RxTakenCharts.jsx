import {
  ChartColumn,
  ChartLine,
  IndianRupee,
  MessageCircleQuestion,
  PackageX,
  Stethoscope,
  Users,
} from "lucide-react";
import { COLLECTED_COLOR, REVENUE_COLOR } from "../../billing/dashboard/chartTheme";
import { compactMoney, niceAxis } from "../../billing/dashboard/dashboardText";
import { useRxTakenCharts } from "../../../queries/hooks/usePharmacyReports";
import { RX_COLLECT_DAYS, RX_TAKEN_LABEL } from "../../../../shared/pharmacyVocab";
import CardTitle from "../CardTitle";
import { ListEmpty, ListFailed, ListLoading } from "../ListStates";
import { inr, showDate } from "../format";
import ChartCard from "./ChartCard";
import PatientTypeTable from "./PatientTypeTable";
import { PercentLine, RankedBars, TimeColumns } from "./Plots";
import { count, decided, errorText, percent, share } from "./rxTakenText";

const NOT_TAKEN_COLOR = "#ea580c";
const CONTEXT_COLOR = "#94a3b8";

const RESULT_SERIES = [
  { key: "taken", label: RX_TAKEN_LABEL.taken, color: COLLECTED_COLOR },
  { key: "not_taken", label: RX_TAKEN_LABEL.not_taken, color: NOT_TAKEN_COLOR },
  { key: "waiting", label: RX_TAKEN_LABEL.waiting, color: CONTEXT_COLOR },
];
const STOCK_SERIES = [
  { key: "unavailable", label: "We did not have it", color: REVENUE_COLOR },
  { key: "other", label: "Any other reason", color: CONTEXT_COLOR },
];

const countColumns = (series) => series.map((s) => ({ ...s, value: (row) => count(row[s.key]) }));
const TOOK_SHARE = { label: "Took %", value: (row) => share(row.taken, decided(row)) };
const PRESCRIPTIONS = { label: "Prescriptions", value: (row) => count(row.prescriptions) };
const BILLED = { label: "Billed", value: (row) => inr(row.amount) };
const RESULT_COLUMNS = [...countColumns(RESULT_SERIES), PRESCRIPTIONS, TOOK_SHARE];

const shortDate = (day) =>
  new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

const trendRows = (trend) =>
  trend.map((row) => ({
    ...row,
    key: row.start,
    name: shortDate(row.start),
    fullName:
      row.start === row.end
        ? showDate(row.start)
        : `${shortDate(row.start)} to ${showDate(row.end)}`,
    amount: Number(row.amount),
    took_share: percent(row.taken, decided(row)),
  }));

const rupeeAxis = (rows) => {
  const { domain, ticks } = niceAxis(rows.map((row) => row.amount * 100));
  return {
    domain: domain.map((paise) => paise / 100),
    ticks: ticks.map((paise) => paise / 100),
    format: (rupees) => compactMoney(rupees * 100),
  };
};

const named = (rows) => rows.map((row) => ({ ...row, key: row.name }));

export default function RxTakenCharts({ period, summary, enabled }) {
  const charts = useRxTakenCharts(period, { enabled });
  if (charts.isError) {
    return (
      <ListFailed onRetry={charts.refetch}>
        {errorText(charts, "Unable to load the graphs. Please try again.")}
      </ListFailed>
    );
  }
  if (!charts.data) return <ListLoading>Loading the graphs…</ListLoading>;
  if (!summary.totals.prescriptions) {
    return <ListEmpty>No prescriptions were written in this period.</ListEmpty>;
  }

  const { bucket, doctors, medicines } = charts.data;
  const trend = trendRows(charts.data.trend);
  const each = bucket === "day" ? "day" : "week";
  const dateLabel = bucket === "day" ? "Date" : "Week";
  const reasons = summary.reasons.map((row) => ({ ...row, name: row.label }));
  const reasonSeries = [{ key: "count", label: "Prescriptions", color: NOT_TAKEN_COLOR }];
  const reasonColumns = [
    ...countColumns(reasonSeries),
    { label: "Share", value: (row) => share(row.count, summary.totals.not_taken) },
  ];
  const stockColumns = [
    ...countColumns(STOCK_SERIES),
    { label: "Not given", value: (row) => count(row.total) },
  ];
  const billedSeries = [{ key: "amount", label: "Billed", color: REVENUE_COLOR }];

  return (
    <div className="prc-grid">
      <ChartCard
        wide
        id="prc-trend"
        icon={ChartColumn}
        title={`Prescriptions taken each ${each}`}
        info={`Every prescription written that ${each}. The last ${RX_COLLECT_DAYS} days can still improve, because patients have ${RX_COLLECT_DAYS} days to buy.`}
        series={RESULT_SERIES}
        nameLabel={dateLabel}
        rows={trend}
        columns={RESULT_COLUMNS}
      >
        <TimeColumns rows={trend} series={RESULT_SERIES} columns={RESULT_COLUMNS} />
      </ChartCard>
      <ChartCard
        id="prc-share"
        icon={ChartLine}
        title="Share that took from us"
        info="Out of prescriptions that are finished. Use this line to see whether a change you made is working."
        nameLabel={dateLabel}
        rows={trend}
        columns={[TOOK_SHARE, PRESCRIPTIONS]}
      >
        <PercentLine
          rows={trend}
          dataKey="took_share"
          color={COLLECTED_COLOR}
          columns={[TOOK_SHARE, PRESCRIPTIONS]}
        />
      </ChartCard>
      <ChartCard
        id="prc-billed"
        icon={IndianRupee}
        title={`Pharmacy billing by prescription ${each}`}
        info="Bill amounts less returns, shown on the date the prescription was written."
        nameLabel={dateLabel}
        rows={trend}
        columns={[BILLED]}
        empty={trend.every((row) => !row.amount) ? "No pharmacy bills in this period." : null}
      >
        <TimeColumns
          rows={trend}
          series={billedSeries}
          columns={[BILLED]}
          axis={rupeeAxis(trend)}
        />
      </ChartCard>
      <ChartCard
        id="prc-reasons"
        icon={MessageCircleQuestion}
        title="Why medicines were not taken"
        info="The reason the counter recorded. Marked given, but no bill means the medicine was marked but never billed."
        nameLabel="Reason"
        rows={reasons}
        columns={reasonColumns}
        empty={reasons.length ? null : "No untaken prescriptions in this period."}
      >
        <RankedBars rows={reasons} series={reasonSeries} columns={reasonColumns} totalKey="count" />
      </ChartCard>
      <ChartCard
        id="prc-medicines"
        icon={PackageX}
        title="Medicines we missed most"
        info="Medicines marked not given at the counter. The ones we did not have come first: these are the ones to stock."
        series={STOCK_SERIES}
        nameLabel="Medicine"
        rows={named(medicines)}
        columns={stockColumns}
        empty={medicines.length ? null : "No medicine was marked not given in this period."}
      >
        <RankedBars
          rows={named(medicines)}
          series={STOCK_SERIES}
          columns={stockColumns}
          totalKey="total"
        />
      </ChartCard>
      <ChartCard
        wide
        id="prc-doctors"
        icon={Stethoscope}
        title="Prescriptions taken by doctor"
        info="Doctors with the most prescriptions first."
        series={RESULT_SERIES}
        nameLabel="Doctor"
        rows={named(doctors)}
        columns={[...RESULT_COLUMNS, BILLED]}
      >
        <RankedBars
          rows={named(doctors)}
          series={RESULT_SERIES}
          columns={[...RESULT_COLUMNS, BILLED]}
          totalKey="prescriptions"
        />
      </ChartCard>
      <section className="flow-card prc-card--wide" aria-labelledby="prc-type">
        <CardTitle icon={Users} id="prc-type">
          New and existing patients
        </CardTitle>
        <PatientTypeTable rows={summary.by_type} />
      </section>
    </div>
  );
}

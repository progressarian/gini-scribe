import { Link } from "react-router-dom";
import { inr } from "../../components/pharmacy/format";
import { usePharmacyDashboard } from "../../queries/hooks/usePharmacyReports";
import { SALE_TYPE_LABEL } from "../../../shared/pharmacyVocab";
import {
  CalendarX,
  CreditCard,
  HandCoins,
  Hourglass,
  LayoutDashboard,
  PackageX,
  ReceiptText,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
import PharmacyShell from "../../components/pharmacy/PharmacyShell";
import CardTitle from "../../components/pharmacy/CardTitle";
import { ListEmpty, ListFailed, ListLoading } from "../../components/pharmacy/ListStates";
import SummaryTiles from "../../components/pharmacy/SummaryTiles";
import TableLoading from "../../components/ui/TableLoading";

const time = (value) =>
  new Date(value).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });

export default function PharmacyDashboardPage() {
  const query = usePharmacyDashboard();
  const d = query.data;

  return (
    <PharmacyShell
      icon={LayoutDashboard}
      title="Pharmacy today"
      info="Sales, money due, stock and expiry · updates every minute"
      actions={
        <>
          <Link className="station-bar-btn" to="/pharmacy/reports">
            Reports
          </Link>
          <Link className="station-bar-btn station-bar-btn--primary" to="/pharmacy/billing">
            Pharmacy bills
          </Link>
        </>
      }
    >
      {query.isError ? (
        <ListFailed onRetry={query.refetch}>
          Unable to load the dashboard. Please try again.
        </ListFailed>
      ) : !d ? (
        <ListLoading>Loading…</ListLoading>
      ) : (
        <>
          <section aria-label="Today's figures">
            <SummaryTiles
              className="phd-tiles"
              tiles={[
                {
                  icon: TrendingUp,
                  label: "Net sales today",
                  value: inr(d.sales.net_sales),
                  note: `${d.sales.bills} bill${d.sales.bills === 1 ? "" : "s"}`,
                  to: "/pharmacy/reports?report=sales",
                },
                {
                  icon: Wallet,
                  label: "Collected today",
                  value: inr(d.collected),
                  to: "/pharmacy/reports?report=collections",
                },
                {
                  icon: HandCoins,
                  label: "Money due",
                  value: inr(d.dues.due),
                  note: `${d.dues.bills} bill${d.dues.bills === 1 ? "" : "s"}`,
                  to: "/pharmacy/credit?tab=dues",
                  tone: Number(d.dues.due) > 0 ? "warn" : null,
                },
                {
                  icon: CreditCard,
                  label: "Credit requests waiting",
                  value: d.pending_credit,
                  to: "/pharmacy/credit",
                  tone: d.pending_credit ? "warn" : null,
                },
                {
                  icon: PackageX,
                  label: "Out of stock",
                  value: d.stock.out_of_stock,
                  note: "Medicines with a minimum set",
                  to: "/pharmacy/stock?filter=out",
                  tone: d.stock.out_of_stock ? "bad" : null,
                },
                {
                  icon: TrendingDown,
                  label: "Below minimum",
                  value: d.stock.low,
                  to: "/pharmacy/stock?filter=low",
                  tone: d.stock.low ? "warn" : null,
                },
                {
                  icon: CalendarX,
                  label: "Expired on shelf",
                  value: d.expiry.expired,
                  note: "Batches",
                  to: "/pharmacy/expiry?bucket=expired",
                  tone: d.expiry.expired ? "bad" : null,
                },
                {
                  icon: Hourglass,
                  label: "Expiring in 30 days",
                  value: d.expiry.within_30,
                  note: "Batches",
                  to: "/pharmacy/expiry?bucket=30",
                  tone: d.expiry.within_30 ? "warn" : null,
                },
              ]}
            />
          </section>

          <section className="flow-card" aria-labelledby="phd-recent-title">
            <CardTitle icon={ReceiptText} id="phd-recent-title">
              Latest bills
            </CardTitle>
            {!d.recent.length ? (
              <ListEmpty>No pharmacy bills yet.</ListEmpty>
            ) : (
              <div className="fset__scroll">
                <TableLoading loading={query.isFetching} />
                <table className="flow-table phs-table" aria-label="Latest bills">
                  <thead>
                    <tr>
                      <th>Bill</th>
                      <th>Patient</th>
                      <th>Type</th>
                      <th className="phs-num">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.recent.map((b) => (
                      <tr key={b.id}>
                        <td data-label="Bill">
                          <Link className="phs-item" to={`/pharmacy/billing/${b.id}`}>
                            {b.bill_no}
                          </Link>
                          <span className="phs-meta">{time(b.finalised_at)}</span>
                        </td>
                        <td data-label="Patient">{b.patient_name}</td>
                        <td data-label="Type">
                          {b.bill_type === "credit_note" ? "Return" : SALE_TYPE_LABEL[b.sale_type]}
                        </td>
                        <td data-label="Amount" className="phs-num">
                          {b.bill_type === "credit_note" ? "−" : ""}
                          {inr(b.net_amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </PharmacyShell>
  );
}

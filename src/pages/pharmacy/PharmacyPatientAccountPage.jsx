import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { BookOpen, HandCoins, UserRound, Wallet } from "lucide-react";
import useAuthStore from "../../stores/authStore";
import { CAPABILITIES, hasAnyCapability, hasCapability } from "../../../shared/permissions";
import { DepositDialog, WriteOffDialog } from "../../components/pharmacy/AccountDialogs";
import { inr, showDate } from "../../components/pharmacy/format";
import { usePatientAccount } from "../../queries/hooks/usePharmacyAccounts";
import { ACCOUNT_ENTRY_LABEL } from "../../../shared/pharmacyVocab";

const OUT = ["bill", "deposit_refund", "voucher_debit", "refund_paid"];

const when = (value) => formatDateTime(value, { padHour: true });

import PatientCreditRequests from "../../components/pharmacy/PatientCreditRequests";
import { usePharmacyLive } from "../../queries/hooks/usePharmacyLive";
import CardTitle from "../../components/pharmacy/CardTitle";
import { ListEmpty, ListFailed, ListLoading } from "../../components/pharmacy/ListStates";
import PharmacyShell from "../../components/pharmacy/PharmacyShell";
import SummaryTiles from "../../components/pharmacy/SummaryTiles";
import { formatDateTime } from "../../../shared/dateFormat.js";
import TableLoading from "../../components/ui/TableLoading";

export default function PharmacyPatientAccountPage() {
  const { patientId } = useParams();
  const role = useAuthStore((s) => s.currentDoctor?.role);
  const canMoney = hasAnyCapability(role, [
    CAPABILITIES.PHARMACY_BILL,
    CAPABILITIES.PHARMACY_COLLECT,
  ]);
  const canAdjust = hasCapability(role, CAPABILITIES.PHARMACY_CREDIT_APPROVE);
  const canSeeLedger = hasAnyCapability(role, [
    CAPABILITIES.PHARMACY_REPORTS,
    CAPABILITIES.PHARMACY_CREDIT_APPROVE,
  ]);
  const query = usePatientAccount(patientId);
  usePharmacyLive({ enabled: canAdjust });
  const [dialog, setDialog] = useState(null);
  const account = query.data;

  return (
    <PharmacyShell
      icon={UserRound}
      title={account?.name ?? "Pharmacy account"}
      sub={
        account
          ? `${[account.file_no, account.phone].filter(Boolean).join(" · ")} · pharmacy account`
          : null
      }
      back={canSeeLedger ? { to: "/pharmacy/ledger", label: "Patient ledger" } : null}
      actions={
        account ? (
          <>
            {canMoney && Number(account.balance) > 0 ? (
              <button
                type="button"
                className="station-bar-btn"
                onClick={() => setDialog({ kind: "refund" })}
              >
                Refund deposit
              </button>
            ) : null}
            {canMoney ? (
              <button
                type="button"
                className="station-bar-btn station-bar-btn--primary"
                onClick={() => setDialog({ kind: "deposit" })}
              >
                Receive deposit
              </button>
            ) : null}
          </>
        ) : null
      }
    >
      {query.isError ? (
        <ListFailed onRetry={query.refetch}>
          Unable to load this account. Please try again.
        </ListFailed>
      ) : !account ? (
        <ListLoading>Loading…</ListLoading>
      ) : (
        <>
          <section aria-label="Account summary">
            <SummaryTiles
              tiles={[
                {
                  icon: Wallet,
                  label: "Deposit balance",
                  value: inr(account.balance),
                  note: "Can be used to pay pharmacy bills",
                },
                {
                  icon: HandCoins,
                  label: "Money due",
                  value: inr(account.open_bills.reduce((sum, b) => sum + Number(b.due_amount), 0)),
                  note: `${account.open_bills.length} bill${account.open_bills.length === 1 ? "" : "s"}`,
                  tone: account.open_bills.length ? "warn" : null,
                },
              ]}
            />
          </section>

          {canAdjust ? <PatientCreditRequests patientId={Number(patientId)} /> : null}

          {account.open_bills.length ? (
            <section className="flow-card" aria-labelledby="pac-open-title">
              <CardTitle icon={HandCoins} id="pac-open-title">
                Bills with money due
              </CardTitle>
              <div className="fset__scroll">
                <table className="flow-table phs-table" aria-label="Bills with money due">
                  <thead>
                    <tr>
                      <th>Bill</th>
                      <th className="phs-num">Bill total</th>
                      <th className="phs-num">Due</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {account.open_bills.map((b) => (
                      <tr key={b.id}>
                        <td data-label="Bill">
                          <Link className="phs-item" to={`/pharmacy/billing/${b.id}`}>
                            {b.bill_no}
                          </Link>
                          <span className="phs-meta">{showDate(b.bill_date)}</span>
                        </td>
                        <td data-label="Bill total" className="phs-num">
                          {inr(b.net_amount)}
                        </td>
                        <td data-label="Due" className="phs-num phb-due">
                          {inr(b.due_amount)}
                        </td>
                        <td className="phb-line-acts">
                          {canAdjust ? (
                            <button
                              type="button"
                              className="flow-btn flow-btn-ghost"
                              aria-label={`Write off due on bill ${b.bill_no}`}
                              onClick={() => setDialog({ kind: "writeoff", bill: b })}
                            >
                              Write off
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          <section className="flow-card" aria-labelledby="pac-statement-title">
            <CardTitle icon={BookOpen} id="pac-statement-title">
              Statement
            </CardTitle>
            {!account.statement.length ? (
              <ListEmpty>Nothing on this account yet.</ListEmpty>
            ) : (
              <div className="fset__scroll">
                <TableLoading loading={query.isFetching} />
                <table className="flow-table phs-table psl-table" aria-label="Account statement">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Type</th>
                      <th>Reference</th>
                      <th>Note</th>
                      <th className="phs-num">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {account.statement.map((s, i) => (
                      <tr key={`${s.ref}-${i}`}>
                        <td data-label="Date">{when(s.at)}</td>
                        <td data-label="Type">{ACCOUNT_ENTRY_LABEL[s.kind] ?? s.kind}</td>
                        <td data-label="Reference">
                          {s.bill_id && s.kind === "bill" ? (
                            <Link className="phs-item" to={`/pharmacy/billing/${s.bill_id}`}>
                              {s.ref}
                            </Link>
                          ) : (
                            <span className="phv-mono">{s.ref}</span>
                          )}
                        </td>
                        <td data-label="Note">{s.note ?? "—"}</td>
                        <td data-label="Amount" className="phs-num">
                          {OUT.includes(s.kind) ? "" : "+"}
                          {inr(s.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {dialog?.kind === "deposit" ? (
            <DepositDialog account={account} onClose={() => setDialog(null)} />
          ) : null}
          {dialog?.kind === "refund" ? (
            <DepositDialog account={account} refund onClose={() => setDialog(null)} />
          ) : null}
          {dialog?.kind === "writeoff" ? (
            <WriteOffDialog bill={dialog.bill} onClose={() => setDialog(null)} />
          ) : null}
        </>
      )}
    </PharmacyShell>
  );
}

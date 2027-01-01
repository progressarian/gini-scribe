import { Link, useNavigate } from "react-router-dom";
import { Plus, ReceiptText, SearchX } from "lucide-react";
import { inr, showDate } from "../../components/pharmacy/format";
import Pagination from "../../components/ui/Pagination";
import { BillStatus } from "./PharmacyBillEditorPage";
import { useBillList } from "../../queries/hooks/usePharmacyBills";
import { SALE_TYPE_LABEL } from "../../../shared/pharmacyVocab";
import PillGroup from "../../components/pharmacy/Pills";
import useUrlState, { useUrlSearch, asNumber } from "../../hooks/useUrlState";
import PharmacyShell from "../../components/pharmacy/PharmacyShell";
import CardTitle from "../../components/pharmacy/CardTitle";
import SearchBox from "../../components/ui/SearchBox";
import { ListEmpty, ListFailed, ListLoading } from "../../components/pharmacy/ListStates";
import TableLoading from "../../components/ui/TableLoading";

const STATUSES = [
  { key: "all", label: "All" },
  { key: "draft", label: "Drafts" },
  { key: "final", label: "Paid" },
];

export default function PharmacyBillsPage() {
  const navigate = useNavigate();
  const { search, setSearch, q } = useUrlSearch("q", () => setPage(1));
  const [status, setStatus] = useUrlState("status", "all");
  const [page, setPage] = useUrlState("page", 1, asNumber);
  const [pageSize, setPageSize] = useUrlState("size", 25, asNumber);

  const list = useBillList({
    ...(q ? { q } : {}),
    status,
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  const rows = list.data?.rows ?? [];
  const total = list.data?.total ?? 0;

  return (
    <PharmacyShell
      icon={ReceiptText}
      title="Pharmacy bills"
      info="OPD, IPD and walk-in sales from the main pharmacy stock"
      actions={
        <>
          <button
            type="button"
            className="station-bar-btn station-bar-btn--primary"
            onClick={() => navigate("/pharmacy/billing/new")}
          >
            <Plus size={15} aria-hidden="true" />
            New bill
          </button>
        </>
      }
    >
      <section className="flow-card" aria-labelledby="phb-list-title">
        <div className="fset__cardhead">
          <CardTitle icon={ReceiptText} id="phb-list-title">
            Bills
          </CardTitle>
          <span className="fset__count">{total}</span>
        </div>
        <div className="phs-filters">
          <SearchBox
            label="Search pharmacy bills"
            placeholder="Search by bill number, patient, file number or IPD number"
            value={search}
            onChange={setSearch}
            alwaysOpen
          />
          <PillGroup
            label="Filter bills by status"
            value={status}
            options={STATUSES}
            onChange={(key) => {
              setStatus(key);
              setPage(1);
            }}
          />
        </div>

        {list.isError ? (
          <ListFailed onRetry={list.refetch}>
            Unable to load pharmacy bills. Please try again.
          </ListFailed>
        ) : list.isLoading ? (
          <ListLoading>Loading pharmacy bills…</ListLoading>
        ) : !rows.length ? (
          q || status !== "all" ? (
            <ListEmpty
              icon={SearchX}
              action={{
                label: "Clear filters",
                onClick: () => {
                  setSearch("");
                  setStatus("all");
                },
              }}
            >
              No bills match the current filters.
            </ListEmpty>
          ) : (
            <ListEmpty>No pharmacy bills yet. Start one with New bill.</ListEmpty>
          )
        ) : (
          <>
            <div className="fset__scroll">
              <TableLoading loading={list.isFetching} />
              <table className="flow-table phs-table" aria-label="Pharmacy bills">
                <thead>
                  <tr>
                    <th>Bill</th>
                    <th>Patient</th>
                    <th>Sale type</th>
                    <th className="phs-num">Medicines</th>
                    <th className="phs-num">Total</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td data-label="Bill">
                        <Link className="phs-item" to={`/pharmacy/billing/${r.id}`}>
                          {r.bill_no ?? "Draft"}
                        </Link>
                        <span className="phs-meta">
                          {r.status === "final"
                            ? showDate(r.bill_date)
                            : `started ${showDate(String(r.created_at).slice(0, 10))}`}
                          {r.created_by_name ? ` by ${r.created_by_name}` : ""}
                        </span>
                      </td>
                      <td data-label="Patient">
                        {r.patient_name}
                        <span className="phs-meta">{r.patient_file_no}</span>
                      </td>
                      <td data-label="Sale type">
                        {SALE_TYPE_LABEL[r.sale_type]}
                        {r.ipd_number ? <span className="phs-meta">{r.ipd_number}</span> : null}
                      </td>
                      <td data-label="Medicines" className="phs-num">
                        {r.line_count}
                      </td>
                      <td data-label="Total" className="phs-num">
                        {inr(r.net_amount)}
                      </td>
                      <td data-label="Status">
                        <BillStatus status={r.status} due={r.due_amount} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={page}
              pageSize={pageSize}
              total={total}
              onChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
              disabled={list.isFetching}
              unit="bills"
            />
          </>
        )}
      </section>
    </PharmacyShell>
  );
}
